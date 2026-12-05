import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { validateLote } from "@/lib/ads/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const parsed = validateLote(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { value } = parsed;

  const agentId = typeof body.agentId === "string" ? body.agentId : "";
  if (!agentId) return NextResponse.json({ error: "Agente não informado." }, { status: 400 });

  const admin = getSupabaseAdmin();

  const { data: agent, error: agentErr } = await admin
    .from("emulator_agents")
    .select("id")
    .eq("id", agentId)
    .eq("user_id", user.id)
    .eq("kind", "ads")
    .maybeSingle();

  if (agentErr) {
    if (isMissingSchemaError(agentErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: agentErr.message }, { status: 500 });
  }
  if (!agent) return NextResponse.json({ error: "Agente não encontrado." }, { status: 404 });

  const quantidade = value.quantidade;

  const { data: lote, error: loteErr } = await admin
    .from("ads_lotes")
    .insert({
      user_id: user.id,
      quantidade,
      portal_link: value.portalLink,
      link_saas: value.linkSaas,
      link_suite: value.linkSuite,
      link_sticker: value.linkSticker,
      legenda_sticker: value.legendaSticker,
      nome_destaque: value.nomeDestaque,
      bio: value.bio,
    })
    .select("id")
    .single();

  if (loteErr) {
    if (isMissingSchemaError(loteErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: loteErr.message }, { status: 500 });
  }

  const jobInserts = Array.from({ length: quantidade }, (_, i) => ({
    user_id: user.id,
    agent_id: agent.id,
    kind: "ads-conta",
    label: `perfil-${i + 1}`,
    template_index: 0,
    input_enc: encrypt(JSON.stringify({
      proxy: value.proxy,
      portalLink: value.portalLink,
      linkSaas: value.linkSaas,
      linkSuite: value.linkSuite,
      linkSticker: value.linkSticker,
      legendaSticker: value.legendaSticker,
      nomeDestaque: value.nomeDestaque,
      bio: value.bio,
    })),
    steps: [],
    status: "queued",
  }));

  const { data: jobs, error: jobsErr } = await admin
    .from("emulator_jobs")
    .insert(jobInserts)
    .select("id");

  if (jobsErr) {
    if (isMissingSchemaError(jobsErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: jobsErr.message }, { status: 500 });
  }

  const perfilInserts = ((jobs ?? []) as { id: string }[]).map((j, i) => ({
    job_id: j.id,
    lote_id: lote.id,
    ads_profile_id: value.adsProfileIds[i] ?? null,
  }));

  const { error: perfisErr } = await admin
    .from("ads_perfis")
    .insert(perfilInserts);

  if (perfisErr) {
    if (isMissingSchemaError(perfisErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: perfisErr.message }, { status: 500 });
  }

  return NextResponse.json({ loteId: lote.id, perfis: perfilInserts.length });
}
