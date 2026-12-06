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
  const modeloId = typeof body.modeloId === "string" ? body.modeloId.trim() : "";
  const appId = typeof body.appId === "string" ? body.appId.trim() : "";
  const linkSticker = typeof body.linkSticker === "string" ? body.linkSticker.trim() : "";
  const nomeDestaque = typeof body.nomeDestaque === "string" ? body.nomeDestaque.trim() : null;

  if (!isUrl(portalLink)) return NextResponse.json({ error: "Portal link inválido." }, { status: 400 });

  const agentId = typeof body.agentId === "string" ? body.agentId : "";
  if (!agentId) return NextResponse.json({ error: "Agente não informado." }, { status: 400 });

  // ── Proxies do lote (opcional) ──
  const rawProxies = Array.isArray(body.proxies) ? body.proxies as Array<{ line?: string; ip?: string | null }> : null;
  if (rawProxies) {
    if (rawProxies.length !== quantidade) {
      return NextResponse.json({ error: `Proxies (${rawProxies.length}) ≠ contas (${quantidade}).` }, { status: 400 });
    }
  }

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

  // ── Buscar app meta ─────────────────────────────────────────
  let linkSaas = "";
  let linkOAuth = "";
  let perfilDestaque: string | null = null;
  let nomeDestaqueApp: string | null = null;

  if (appId) {
    const { data: app, error: appErr } = await admin
      .from("ads_apps_meta")
      .select("id, link_add, perfil_destaque, nome_destaque, ativo")
      .eq("id", appId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (appErr) return NextResponse.json({ error: appErr.message }, { status: 500 });
    if (!app) return NextResponse.json({ error: "App não encontrado." }, { status: 404 });
    if (!app.ativo) return NextResponse.json({ error: "App inativo." }, { status: 400 });

    linkSaas = app.link_add;
    linkOAuth = app.link_add;
    perfilDestaque = app.perfil_destaque;
    nomeDestaqueApp = app.nome_destaque;
  } else {
    linkSaas = typeof body.linkSaas === "string" ? body.linkSaas.trim() : "";
  }

  if (!isUrl(linkSaas)) return NextResponse.json({ error: "Link OAuth inválido." }, { status: 400 });

  // ── Validar ALVO_ERRADO ─────────────────────────────────────
  if (linkSticker && linkOAuth) {
    try {
      const oauthHost = new URL(linkOAuth).hostname;
      const stickerHost = new URL(linkSticker).hostname;
      if (oauthHost !== stickerHost) {
        return NextResponse.json({
          error: `ALVO_ERRADO: OAuth aponta para ${oauthHost} mas sticker para ${stickerHost}`,
        }, { status: 400 });
      }
    } catch {}
  }

  // ── Buscar pool de mídia e texto ────────────────────────────
  const modeloFilter = modeloId ? { modelo_id: modeloId } : {};

  const basePerfilQ = admin.from("ads_midias").select("id, public_url").eq("user_id", user.id).eq("tipo", "perfil").order("criado_em");
  const baseStoryQ = admin.from("ads_midias").select("id, public_url").eq("user_id", user.id).eq("tipo", "story").order("criado_em");
  const baseBioQ = admin.from("ads_textos").select("id, texto").eq("user_id", user.id).eq("tipo", "bio").order("criado_em");
  const baseLegendaQ = admin.from("ads_textos").select("id, texto").eq("user_id", user.id).eq("tipo", "legenda").order("criado_em");

  const [perfilPool, storyPool, bioPool, legendaPool] = await Promise.all([
    modeloId ? basePerfilQ.eq("modelo_id", modeloId) : basePerfilQ,
    modeloId ? baseStoryQ.eq("modelo_id", modeloId) : baseStoryQ,
    modeloId ? baseBioQ.eq("modelo_id", modeloId) : baseBioQ,
    modeloId ? baseLegendaQ.eq("modelo_id", modeloId) : baseLegendaQ,
  ]);

  const perfilItems = perfilPool.data ?? [];
  const storyItems = storyPool.data ?? [];
  const bioItems = bioPool.data ?? [];
  const legendaItems = legendaPool.data ?? [];

  // ── Verificar estoque — bloqueia só se pool vazia (perfil ou story) ──
  const faltam: string[] = [];
  if (perfilItems.length === 0) faltam.push("fotos de perfil");
  if (storyItems.length === 0) faltam.push("fotos de story");

  if (faltam.length) {
    return NextResponse.json({ error: `Pool vazia: ${faltam.join(", ")}` }, { status: 400 });
  }

  // ── Distribuição em rodízio (repetição permitida) ───────────
  const perfis = Array.from({ length: quantidade }, (_, i) => perfilItems[i % perfilItems.length]);
  const stories = Array.from({ length: quantidade }, (_, i) => storyItems[i % storyItems.length]);
  const bios = bioItems.length > 0
    ? Array.from({ length: quantidade }, (_, i) => bioItems[i % bioItems.length])
    : Array.from({ length: quantidade }, () => ({ id: null, texto: "" }));
  const legendas = legendaItems.length > 0
    ? Array.from({ length: quantidade }, (_, i) => legendaItems[i % legendaItems.length])
    : Array.from({ length: quantidade }, () => ({ id: null, texto: "" }));

  // ── Criar lote ───────────────────────────────────────────────
  const { data: lote, error: loteErr } = await admin
    .from("ads_lotes")
    .insert({
      user_id: user.id,
      quantidade,
      portal_link: portalLink,
      link_saas: linkSaas,
      link_suite: "https://business.facebook.com",
      link_sticker: linkSticker || null,
      legenda_sticker: null,
      nome_destaque: nomeDestaque,
      bio: null,
      modelo_id: modeloId || null,
      app_id: appId || null,
    })
    .select("id")
    .single();

  if (loteErr) {
    if (isMissingSchemaError(loteErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_modelos_apps.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: loteErr.message }, { status: 500 });
  }

  // ── Criar jobs com input individual por conta ────────────────
  const jobInserts = Array.from({ length: quantidade }, (_, i) => ({
    user_id: user.id,
    agent_id: agent.id,
    kind: "vps-conta",
    label: `vps-${i + 1}`,
    template_index: 0,
    input_enc: encrypt(JSON.stringify({
      portalLink,
      linkSaas,
      linkOAuth: linkOAuth || undefined,
      linkSticker: linkSticker || undefined,
      legendaSticker: legendas[i].texto || undefined,
      nomeDestaque,
      perfilDestaque: perfilDestaque || undefined,
      nomeDestaqueApp: nomeDestaqueApp || undefined,
      bio: bios[i].texto || undefined,
      fotoPerfil: perfis[i].public_url,
      fotoStory: stories[i].public_url,
      proxyLine: rawProxies?.[i]?.line || undefined,
      proxyTestIp: rawProxies?.[i]?.ip || undefined,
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

  const jobIds = ((jobs ?? []) as { id: string }[]).map((j) => j.id);

  // ── Criar perfis com referências de mídia ────────────────────
  const perfilInserts = jobIds.map((jobId, i) => ({
    job_id: jobId,
    lote_id: lote.id,
    midia_perfil_id: perfis[i].id,
    midia_story_id: stories[i].id,
    texto_bio_id: bios[i].id ?? undefined,
    texto_legenda_id: legendas[i].id ?? undefined,
    proxy_line: rawProxies?.[i]?.line || undefined,
    proxy_ip: rawProxies?.[i]?.ip || undefined,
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
