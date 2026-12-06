import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const agentId = typeof body.agentId === "string" ? body.agentId : "";
  const proxies = Array.isArray(body.proxies) ? body.proxies.filter((p): p is string => typeof p === "string") : [];

  if (!agentId) return NextResponse.json({ error: "Agente não informado." }, { status: 400 });
  if (proxies.length === 0) return NextResponse.json({ error: "Nenhuma proxy informada." }, { status: 400 });
  if (proxies.length > 50) return NextResponse.json({ error: "Máximo 50 proxies." }, { status: 400 });

  const admin = getSupabaseAdmin();

  const { data: agent } = await admin
    .from("emulator_agents")
    .select("id")
    .eq("id", agentId)
    .eq("user_id", user.id)
    .eq("kind", "ads")
    .maybeSingle();

  if (!agent) return NextResponse.json({ error: "Agente não encontrado." }, { status: 404 });

  const { data: test, error: testErr } = await admin
    .from("ads_proxy_tests")
    .insert({
      agent_id: agentId,
      user_id: user.id,
      lines: proxies,
      status: "pending",
    })
    .select("id")
    .single();

  if (testErr) return NextResponse.json({ error: testErr.message }, { status: 500 });

  return NextResponse.json({ testId: test.id });
}

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const testId = req.nextUrl.searchParams.get("testId");
  if (!testId) return NextResponse.json({ error: "testId obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: test, error: testErr } = await admin
    .from("ads_proxy_tests")
    .select("id, status, results")
    .eq("id", testId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (testErr) return NextResponse.json({ error: testErr.message }, { status: 500 });
  if (!test) return NextResponse.json({ error: "Teste não encontrado." }, { status: 404 });

  return NextResponse.json({
    status: test.status,
    results: test.results,
  });
}
