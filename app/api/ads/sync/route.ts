import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!bearer) return NextResponse.json({ error: "Token obrigatório" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const hash = hashToken(bearer);

  const { data: agent } = await admin
    .from("emulator_agents")
    .select("id")
    .eq("token_hash", hash)
    .eq("kind", "ads")
    .maybeSingle();

  if (!agent) return NextResponse.json({ error: "Agente não encontrado" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido" }, { status: 400 });
  }

  const updates: Record<string, unknown> = {
    last_seen_at: new Date().toISOString(),
  };

  if (typeof body.engine === "string") {
    updates.agent_version = body.engine;
  }

  if (typeof body.capacidade === "object" && body.capacidade !== null) {
    const cap = body.capacidade as Record<string, unknown>;
    if (typeof cap.maxContextos === "number") {
      updates.slots = cap.maxContextos;
    }
  }

  if (Array.isArray(body.media)) {
    updates.media = body.media;
  }

  if (typeof body.proxyTotal === "number" || typeof body.proxyLivres === "number") {
    updates.proxy_info = {
      total: typeof body.proxyTotal === "number" ? body.proxyTotal : 0,
      livres: typeof body.proxyLivres === "number" ? body.proxyLivres : 0,
      intervaloMin: typeof body.proxyIntervaloMin === "number" ? body.proxyIntervaloMin : 0,
    };
  }

  const agentId = (agent as { id: string }).id;

  const { error } = await admin
    .from("emulator_agents")
    .update(updates)
    .eq("id", agentId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // ── Accept proxy test results from agent ──
  if (body.proxyTestId && typeof body.proxyTestId === "string" && Array.isArray(body.proxyTestResults)) {
    await admin
      .from("ads_proxy_tests")
      .update({ results: body.proxyTestResults, status: "done" })
      .eq("id", body.proxyTestId)
      .eq("agent_id", agentId);
  }

  // ── Check for pending proxy test ──
  let proxyTest: { id: string; lines: string[] } | null = null;
  try {
    const { data: pending } = await admin
      .from("ads_proxy_tests")
      .select("id, lines")
      .eq("agent_id", agentId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (pending) {
      proxyTest = { id: pending.id, lines: pending.lines as string[] };
      await admin
        .from("ads_proxy_tests")
        .update({ status: "testing" })
        .eq("id", pending.id);
    }
  } catch {}

  return NextResponse.json({ ok: true, proxyTest });
}
