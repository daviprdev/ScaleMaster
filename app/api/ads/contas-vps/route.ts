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

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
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
  const linkOAuth = typeof body.linkOAuth === "string" ? body.linkOAuth.trim() : "";
  const linkSticker = typeof body.linkSticker === "string" ? body.linkSticker.trim() : "";
  const linkSuite = typeof body.linkSuite === "string" ? body.linkSuite.trim() : "";
  const legendaSticker = typeof body.legendaSticker === "string" ? body.legendaSticker.trim() : null;
  const nomeDestaque = typeof body.nomeDestaque === "string" ? body.nomeDestaque.trim() : null;

  if (!isUrl(portalLink)) return NextResponse.json({ error: "Portal link inválido." }, { status: 400 });
  if (!isUrl(linkSaas)) return NextResponse.json({ error: "Link SaaS inválido." }, { status: 400 });
  if (linkSticker && !linkSticker.startsWith("https://")) {
    return NextResponse.json({ error: "Link do sticker deve começar com https://" }, { status: 400 });
  }
  if (linkOAuth && !isUrl(linkOAuth)) {
    return NextResponse.json({ error: "Link OAuth inválido." }, { status: 400 });
  }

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

  // ── Buscar mídias e textos livres da pool ────────────────────
  const [perfilPool, storyPool, bioPool, legendaPool] = await Promise.all([
    admin.from("ads_midias").select("id, public_url").eq("user_id", user.id).eq("tipo", "perfil").eq("estado", "livre").order("criado_em"),
    admin.from("ads_midias").select("id, public_url").eq("user_id", user.id).eq("tipo", "story").eq("estado", "livre").order("criado_em"),
    admin.from("ads_textos").select("id, texto").eq("user_id", user.id).eq("tipo", "bio").eq("estado", "livre").order("criado_em"),
    admin.from("ads_textos").select("id, texto").eq("user_id", user.id).eq("tipo", "legenda").eq("estado", "livre").order("criado_em"),
  ]);

  // ── Verificar estoque ────────────────────────────────────────
  const faltam: string[] = [];
  const nPerfil = (perfilPool.data ?? []).length;
  const nStory = (storyPool.data ?? []).length;
  const nBio = (bioPool.data ?? []).length;
  const nLegenda = (legendaPool.data ?? []).length;

  if (nPerfil < quantidade) faltam.push(`${quantidade - nPerfil} fotos de perfil`);
  if (nStory < quantidade) faltam.push(`${quantidade - nStory} fotos de story`);
  if (nBio < quantidade) faltam.push(`${quantidade - nBio} bios`);
  if (nLegenda < quantidade) faltam.push(`${quantidade - nLegenda} legendas`);

  if (faltam.length) {
    return NextResponse.json({ error: `Faltam: ${faltam.join(", ")}` }, { status: 400 });
  }

  // ── Sortear sem repetição ────────────────────────────────────
  const perfis = shuffle(perfilPool.data!).slice(0, quantidade);
  const stories = shuffle(storyPool.data!).slice(0, quantidade);
  const bios = shuffle(bioPool.data!).slice(0, quantidade);
  const legendas = shuffle(legendaPool.data!).slice(0, quantidade);

  // ── Verificar ALVO_ERRADO ────────────────────────────────────
  if (linkOAuth && linkSticker && linkOAuth !== linkSticker) {
    const oauthHost = new URL(linkOAuth).hostname;
    const stickerHost = new URL(linkSticker).hostname;
    if (oauthHost !== stickerHost) {
      return NextResponse.json({
        error: `ALVO_ERRADO: OAuth aponta para ${oauthHost} mas sticker para ${stickerHost}`,
      }, { status: 400 });
    }
  }

  // ── Criar lote ───────────────────────────────────────────────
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
      bio: null,
    })
    .select("id")
    .single();

  if (loteErr) {
    if (isMissingSchemaError(loteErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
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
      legendaSticker: legendas[i].texto,
      nomeDestaque,
      bio: bios[i].texto,
      fotoPerfil: perfis[i].public_url,
      fotoStory: stories[i].public_url,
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
    texto_bio_id: bios[i].id,
    texto_legenda_id: legendas[i].id,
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

  // ── Marcar mídias e textos como usados ───────────────────────
  const midiaIds = [...perfis, ...stories].map((m) => m.id);
  const textoIds = [...bios, ...legendas].map((t) => t.id);

  await Promise.all([
    admin.from("ads_midias").update({ estado: "usada" }).in("id", midiaIds),
    admin.from("ads_textos").update({ estado: "usada" }).in("id", textoIds),
  ]);

  return NextResponse.json({ loteId: lote.id, perfis: perfilInserts.length });
}
