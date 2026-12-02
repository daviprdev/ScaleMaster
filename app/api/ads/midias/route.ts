import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return NextResponse.json({ error: "Token ausente" }, { status: 401 });

  const hash = hashToken(token);
  const admin = getSupabaseAdmin();

  const { data: agent, error: agentErr } = await admin
    .from("emulator_agents")
    .select("id")
    .eq("token_hash", hash)
    .eq("kind", "ads")
    .maybeSingle();

  if (agentErr) return NextResponse.json({ error: agentErr.message }, { status: 500 });
  if (!agent) return NextResponse.json({ error: "Agente não encontrado" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido" }, { status: 400 });
  }

  const media = Array.isArray(body.media) ? body.media : [];
  const adsProfiles = Array.isArray(body.adsProfiles) ? body.adsProfiles : undefined;

  const updatePayload: Record<string, unknown> = { media, last_seen_at: new Date().toISOString() };
  if (adsProfiles !== undefined) updatePayload.ads_profiles = adsProfiles;

  const { error: updateErr } = await admin
    .from("emulator_agents")
    .update(updatePayload)
    .eq("id", (agent as { id: string }).id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
