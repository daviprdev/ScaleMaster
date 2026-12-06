import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import type {
  AdsAgent,
  AdsAgentMedia,
  AdsAppMeta,
  AdsAvailableProfile,
  AdsContadores,
  AdsLote,
  AdsModelo,
  AdsPerfil,
  AdsPerfilStatus,
  AdsResponse,
} from "./types";

const ONLINE_MS = 15_000;

function isOnline(lastSeen: string | null, now = Date.now()): boolean {
  if (!lastSeen) return false;
  return now - new Date(lastSeen).getTime() < ONLINE_MS;
}

function parseMedia(raw: unknown): AdsAgentMedia {
  if (!raw || !Array.isArray(raw)) return { story: [], perfil: [] };
  const story: string[] = [];
  const perfil: string[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || !item) continue;
    const i = item as Record<string, unknown>;
    const name = typeof i.name === "string" ? i.name : "";
    if (i.pasta === "story") story.push(name);
    else if (i.pasta === "perfil") perfil.push(name);
  }
  return { story, perfil };
}

function parseProxyInfo(raw: unknown): { total: number; livres: number; intervaloMin: number } {
  if (!raw || typeof raw !== "object") return { total: 0, livres: 0, intervaloMin: 0 };
  const r = raw as Record<string, unknown>;
  return {
    total: typeof r.total === "number" ? r.total : 0,
    livres: typeof r.livres === "number" ? r.livres : 0,
    intervaloMin: typeof r.intervaloMin === "number" ? r.intervaloMin : 0,
  };
}

function parseAdsProfiles(raw: unknown): AdsAvailableProfile[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null && typeof (p as Record<string, unknown>).id === "string")
    .map((p) => ({
      id: p.id as string,
      serial: typeof p.serial === "string" ? p.serial : "",
      name: typeof p.name === "string" ? p.name : "",
      remark: typeof p.remark === "string" ? p.remark : "",
      group: typeof p.group === "string" ? p.group : "",
    }));
}

interface AgentRow {
  id: string;
  hostname: string | null;
  agent_version: string | null;
  slots: number | null;
  media: unknown;
  ads_profiles: unknown;
  proxy_info: unknown;
  last_seen_at: string | null;
  created_at: string;
}

interface PerfilRow {
  id: string;
  job_id: string;
  lote_id: string;
  perfil_id: string | null;
  ads_profile_id: string | null;
  username: string | null;
  status: string;
  motivo: string | null;
  criado_em: string;
  midia_perfil: { public_url: string } | null;
  midia_story: { public_url: string } | null;
  texto_bio: { texto: string } | null;
  texto_legenda: { texto: string } | null;
  proxy_ip: string | null;
  proxy_line: string | null;
}

interface JobRow {
  id: string;
  steps: unknown;
  status: string;
  kind: string;
}

interface LoteRow {
  id: string;
  quantidade: number;
  portal_link: string;
  link_saas: string;
  link_suite: string;
  link_sticker: string | null;
  legenda_sticker: string | null;
  nome_destaque: string | null;
  bio: string | null;
  status: string;
  criado_em: string;
}

export async function loadAds(admin: SupabaseClient, userId: string): Promise<AdsResponse> {
  const now = Date.now();

  const { data: agentRows, error: agentErr } = await admin
    .from("emulator_agents")
    .select("id, hostname, agent_version, slots, media, ads_profiles, proxy_info, last_seen_at, created_at")
    .eq("user_id", userId)
    .eq("kind", "ads")
    .order("last_seen_at", { ascending: false, nullsFirst: false });

  if (agentErr) {
    if (isMissingSchemaError(agentErr)) {
      return { available: false, agents: [], modelos: [], apps: [], lotes: [], contadores: { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0, caiu: 0, rodando: 0, falhas: 0 } };
    }
    throw agentErr;
  }

  const agents: AdsAgent[] = ((agentRows ?? []) as AgentRow[]).map((r) => ({
    id: r.id,
    online: isOnline(r.last_seen_at, now),
    lastSeenAt: r.last_seen_at,
    agentVersion: r.agent_version,
    hostname: r.hostname,
    slots: r.slots,
    media: parseMedia(r.media),
    adsProfiles: parseAdsProfiles(r.ads_profiles),
    proxyInfo: parseProxyInfo(r.proxy_info),
    criadoEm: r.created_at,
  }));

  // ── Modelos e Apps ───────────────────────────────────────────
  const [modeloRes, appRes] = await Promise.all([
    admin.from("ads_modelos").select("id, nome, ativo, criado_em").eq("user_id", userId).order("criado_em", { ascending: false }),
    admin.from("ads_apps_meta").select("id, nome, link_add, perfil_destaque, nome_destaque, ativo, criado_em").eq("user_id", userId).order("criado_em", { ascending: false }),
  ]);

  let modelos: AdsModelo[] = [];
  if (!modeloRes.error) {
    const modeloIds = (modeloRes.data ?? []).map((m: { id: string }) => m.id);
    let poolCounts: Record<string, { perfil: number; story: number; bio: number; legenda: number }> = {};
    if (modeloIds.length > 0) {
      const [mc, tc] = await Promise.all([
        admin.from("ads_midias").select("modelo_id, tipo").in("modelo_id", modeloIds),
        admin.from("ads_textos").select("modelo_id, tipo").in("modelo_id", modeloIds),
      ]);
      for (const m of mc.data ?? []) {
        const mid = m.modelo_id as string;
        if (!poolCounts[mid]) poolCounts[mid] = { perfil: 0, story: 0, bio: 0, legenda: 0 };
        if (m.tipo === "perfil") poolCounts[mid].perfil++;
        else if (m.tipo === "story") poolCounts[mid].story++;
      }
      for (const t of tc.data ?? []) {
        const mid = t.modelo_id as string;
        if (!poolCounts[mid]) poolCounts[mid] = { perfil: 0, story: 0, bio: 0, legenda: 0 };
        if (t.tipo === "bio") poolCounts[mid].bio++;
        else if (t.tipo === "legenda") poolCounts[mid].legenda++;
      }
    }
    modelos = (modeloRes.data ?? []).map((m: { id: string; nome: string; ativo: boolean; criado_em: string }) => ({
      id: m.id,
      nome: m.nome,
      ativo: m.ativo,
      criadoEm: m.criado_em,
      pool: poolCounts[m.id] ?? { perfil: 0, story: 0, bio: 0, legenda: 0 },
    }));
  }

  const apps: AdsAppMeta[] = (appRes.data ?? []).map((a: { id: string; nome: string; link_add: string; perfil_destaque: string | null; nome_destaque: string | null; ativo: boolean; criado_em: string }) => ({
    id: a.id,
    nome: a.nome,
    linkAdd: a.link_add,
    perfilDestaque: a.perfil_destaque,
    nomeDestaque: a.nome_destaque,
    ativo: a.ativo,
    criadoEm: a.criado_em,
  }));

  const { data: loteRows, error: loteErr } = await admin
    .from("ads_lotes")
    .select("id, quantidade, portal_link, link_saas, link_suite, link_sticker, legenda_sticker, nome_destaque, bio, status, criado_em")
    .eq("user_id", userId)
    .order("criado_em", { ascending: false })
    .limit(20);

  if (loteErr) {
    if (isMissingSchemaError(loteErr)) {
      return { available: true, agents, modelos, apps, lotes: [], contadores: { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0, caiu: 0, rodando: 0, falhas: 0 } };
    }
    throw loteErr;
  }

  const loteIds = ((loteRows ?? []) as LoteRow[]).map((l) => l.id);

  let perfilRows: PerfilRow[] = [];
  let jobMap = new Map<string, JobRow>();

  if (loteIds.length > 0) {
    const { data: pRows, error: pErr } = await admin
      .from("ads_perfis")
      .select("id, job_id, lote_id, perfil_id, ads_profile_id, username, status, motivo, criado_em, proxy_ip, proxy_line, midia_perfil:ads_midias!midia_perfil_id(public_url), midia_story:ads_midias!midia_story_id(public_url), texto_bio:ads_textos!texto_bio_id(texto), texto_legenda:ads_textos!texto_legenda_id(texto)")
      .in("lote_id", loteIds)
      .order("criado_em", { ascending: true });

    if (pErr && !isMissingSchemaError(pErr)) throw pErr;
    perfilRows = (pRows ?? []) as unknown as PerfilRow[];

    const jobIds = perfilRows.map((p) => p.job_id);
    if (jobIds.length > 0) {
      const { data: jRows, error: jErr } = await admin
        .from("emulator_jobs")
        .select("id, steps, status, kind")
        .in("id", jobIds);
      if (jErr && !isMissingSchemaError(jErr)) throw jErr;
      for (const j of (jRows ?? []) as JobRow[]) {
        jobMap.set(j.id, j);
      }
    }
  }

  const contadores: AdsContadores = { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0, caiu: 0, rodando: 0, falhas: 0 };

  const lotes: AdsLote[] = ((loteRows ?? []) as LoteRow[]).map((l) => {
    const perfis: AdsPerfil[] = perfilRows
      .filter((p) => p.lote_id === l.id)
      .map((p) => {
        const job = jobMap.get(p.job_id);
        const perfil: AdsPerfil = {
          id: p.id,
          jobId: p.job_id,
          loteId: p.lote_id,
          perfilId: p.perfil_id,
          adsProfileId: p.ads_profile_id,
          username: p.username,
          status: p.status as AdsPerfilStatus,
          motivo: p.motivo,
          criadoEm: p.criado_em,
          steps: Array.isArray(job?.steps) ? (job.steps as unknown[]) : [],
          jobStatus: job?.status ?? "queued",
          jobKind: job?.kind ?? "ads-conta",
          midiaPerfilUrl: p.midia_perfil?.public_url ?? null,
          midiaStoryUrl: p.midia_story?.public_url ?? null,
          textoBio: p.texto_bio?.texto ?? null,
          textoLegenda: p.texto_legenda?.texto ?? null,
          proxyIp: p.proxy_ip ?? null,
          proxyLine: p.proxy_line ?? null,
        };

        contadores.total++;
        switch (p.status) {
          case "conectada":
            contadores.conectadas++;
            contadores.criadas++;
            break;
          case "convite":
            contadores.convites++;
            contadores.criadas++;
            break;
          case "caida":
          case "bloqueada":
            contadores.caidas++;
            contadores.falhas++;
            break;
          case "caiu":
            contadores.caiu++;
            break;
          case "criando":
          case "conectando":
          case "aguardando_otp":
            contadores.rodando++;
            break;
        }

        return perfil;
      });

    return {
      id: l.id,
      quantidade: l.quantidade,
      portalLink: l.portal_link,
      linkSaas: l.link_saas,
      linkSuite: l.link_suite,
      linkSticker: l.link_sticker,
      legendaSticker: l.legenda_sticker,
      nomeDestaque: l.nome_destaque,
      bio: l.bio,
      status: l.status,
      criadoEm: l.criado_em,
      perfis,
    };
  });

  return { available: true, agents, modelos, apps, lotes, contadores };
}
