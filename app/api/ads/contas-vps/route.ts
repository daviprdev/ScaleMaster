import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";
import { isMissingSchemaError } from "@/lib/queue-insights/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUrl(v: string): boolean {
  try { new URL(v); return true; } catch { return false; }
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const quantidade = typeof body.quantidade === "number" ? Math.floor(body.quantidade) : 0;
  if (quantidade < 1 || quantidade > 50) {
    return NextResponse.json({ error: "Quantidade deve ser entre 1 e 50." }, { status: 400 });
  }

  const portalLink = typeof body.portalLink === "string" ? body.portalLink.trim() : "";
  const linkSaas = typeof body.linkSaas === "string" ? body.linkSaas.trim() : "";
  const linkSticker = typeof body.linkSticker === "string" ? body.linkSticker.trim() : "";
  const linkSuite = typeof body.linkSuite === "string" ? body.linkSuite.trim() : "";
  const legendaSticker = typeof body.legendaSticker === "string" ? body.legendaSticker.trim() : null;
  const nomeDestaque = typeof body.nomeDestaque === "string" ? body.nomeDestaque.trim() : null;
  const bio = typeof body.bio === "string" ? body.bio.trim() : null;

  if (!isUrl(portalLink)) return NextResponse.json({ error: "Portal link inválido." }, { status: 400 });
  if (!isUrl(linkSaas)) return NextResponse.json({ error: "Link SaaS inválido." }, { status: 400 });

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

  const { data: lote, error: loteErr } = await admin
    .from("ads_lotes")
    .insert({
      user_id: user.id,
      quantidade,
      portal_link: portalLink,
      link_saas: linkSaas,
      link_suite: linkSuite || "https://business.facebook.com",
      link_sticker: linkSticker || null,
      legenda_sticker: legendaSticker,
      nome_destaque: nomeDestaque,
      bio,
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
    kind: "vps-conta",
    label: `vps-${i + 1}`,
    template_index: 0,
    input_enc: encrypt(JSON.stringify({
      portalLink,
      linkSaas,
      linkSticker,
      legendaSticker,
      nomeDestaque,
      bio,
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

  const perfilInserts = ((jobs ?? []) as { id: string }[]).map((j) => ({
    job_id: j.id,
    lote_id: lote.id,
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
