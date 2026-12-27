/**
 * lib/inspiration-scrape.ts — busca de perfil nas Inspirações, DURÁVEL no
 * servidor e com troca automática de fonte.
 *
 * Fluxo:
 *   1. POST /api/inspirations/scrape cria uma linha em `inspiration_scrape_searches`
 *      (status 'running').
 *   2. `advanceSearch` avança a busca (polling da página ou cron
 *      finalize-inspiration-scrapes) e salva em `scraped_profiles`.
 *   3. Fontes, nesta ordem, só as configuradas: HikerAPI → Apify →
 *      ScrapeCreators. Quando uma fica sem saldo (ou recusa a chave), a MESMA
 *      busca continua na próxima, mantendo os reels que já vieram.
 *
 * Todas buscam o perfil inteiro. A ScrapeCreators fica por último porque não
 * traz reels fixados nem legenda (a legenda custa 1 crédito por reel).
 *
 * Claim atômico (`processing_until`) impede que página e cron avancem a
 * mesma busca ao mesmo tempo.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  fetchUserReels,
  fetchPostDetail,
  type ReelItem,
} from "@/lib/scrapecreators-client";
import {
  hikerConfigured,
  hikerUserByUsername,
  hikerUserClipsChunk,
  HikerApiError,
  type HikerMedia,
} from "@/lib/hikerapi-client";
import {
  apifyConfigured,
  ApifySourceError,
  getReelsRun,
  hitChargeLimit,
  listRunReels,
  startReelsRun,
  type ApifyReel,
} from "@/lib/apify-reels-client";

// ── Compatibilidade com Clone (uso compartilhado de Apify) ────────────────────
// O Clone ainda usa Apify e importa `listAllItems` desta lib. A função foi
// movida para cá para manter o contrato de importação sem quebrar o build.
// Não é usada pelo fluxo de Inspirações (ver lib/apify-reels-client.ts).
import type { ApifyClient } from "apify-client";

/**
 * Lista todos os itens de um dataset do Apify, paginando automaticamente.
 * Usado pelo Clone (app/api/clone/search/poll) — NÃO usado por Inspirações.
 */
export async function listAllItems(
  client: ApifyClient,
  datasetId: string,
  limit = 1000
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  let offset = 0;
  while (true) {
    const { items } = await client.dataset(datasetId).listItems({
      offset,
      limit,
    });
    if (!items || items.length === 0) break;
    all.push(...(items as Record<string, unknown>[]));
    if (items.length < limit) break;
    offset += items.length;
  }
  return all;
}

/** Tempo máximo de uma busca antes de expirar (3h). */
export const SEARCH_EXPIRE_MS = 3 * 60 * 60 * 1000;
const CLAIM_MS = 55_000;

/** Limite de segurança contra loops infinitos de paginação. */
const MAX_PAGES = 500;

const GRADIENTS = [
  "from-violet-600 to-purple-800",
  "from-cyan-500 to-blue-700",
  "from-pink-500 to-rose-700",
  "from-emerald-500 to-teal-700",
  "from-amber-500 to-orange-700",
  "from-indigo-500 to-violet-700",
  "from-red-500 to-pink-700",
  "from-teal-500 to-cyan-700",
  "from-fuchsia-500 to-purple-700",
  "from-lime-500 to-green-700",
  "from-sky-500 to-indigo-700",
  "from-orange-500 to-amber-700",
];

export interface SearchRow {
  id: string;
  user_id: string;
  username: string;
  run_ids: string[];
  fallback_run_ids: string[];
  limit_items: number;
  status: "running" | "done" | "error";
  created_at: string;
  updated_at: string;
  error_message: string | null;
  reel_count: number | null;
}

export type AdvanceResult =
  | { status: "running" }
  | { status: "done"; reels: InspirationReelPayload[] }
  | { status: "error"; error: string };

export interface InspirationReelPayload {
  id: string;
  shortCode: string;
  thumbnailUrl: string | null;
  videoUrl: string;
  caption: string;
  originalCaption: string | null;
  sourceUrl: string | null;
  views: number;
  likes: number;
  comments: number;
  duration: number;
  owner: string;
  gradient: string;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@/, "").replace(/\/+$/, "").toLowerCase();
}

// ── Normalização de ReelItem (ScrapeCreators) → InspirationReelPayload ────────

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Extrai a melhor URL de vídeo disponível. */
function extractVideoUrl(media: ReelItem["media"]): string {
  const versions = media.video_versions;
  if (Array.isArray(versions) && versions.length > 0) {
    // Pega a de maior resolução (maior width)
    const sorted = [...versions].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
    return sorted[0]?.url ?? "";
  }
  return "";
}

/** Extrai thumbnail. */
function extractThumbnail(media: ReelItem["media"]): string | null {
  if (str(media.display_uri)) return media.display_uri!;
  const candidates = media.image_versions2?.candidates;
  if (Array.isArray(candidates) && candidates.length > 0) {
    const sorted = [...candidates].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
    return sorted[0]?.url ?? null;
  }
  return null;
}

/**
 * Converte um ReelItem da ScrapeCreators no formato interno do Scale Master.
 *
 * A legenda vem de `caption.text` quando disponível. A documentação informa
 * que a listagem pode não trazer legendas — nesse caso, `originalCaption`
 * fica null e pode ser complementado via fetchPostDetail.
 */
export function normalizeReelItem(
  item: ReelItem,
  fallbackUsername: string,
  index: number
): InspirationReelPayload {
  const m = item.media;
  const captionText = m.caption?.text ?? null;
  const owner = m.owner?.username ?? m.user?.username ?? fallbackUsername;
  const shortCode = m.code ?? "";
  const permalink = m.url || (shortCode ? `https://www.instagram.com/reel/${shortCode}/` : null);

  return {
    id: m.pk ?? m.id ?? shortCode ?? String(index),
    shortCode,
    thumbnailUrl: extractThumbnail(m),
    videoUrl: extractVideoUrl(m),
    caption: captionText ?? "",
    originalCaption: captionText,
    sourceUrl: permalink,
    views: num(m.play_count ?? m.ig_play_count),
    likes: num(m.like_count),
    comments: num(m.comment_count),
    duration: num(m.video_duration),
    owner,
    gradient: GRADIENTS[index % GRADIENTS.length],
  };
}

/** Converte uma mídia da HikerAPI no formato interno do Scale Master. */
export function normalizeHikerMedia(
  m: HikerMedia,
  fallbackUsername: string,
  index: number
): InspirationReelPayload {
  const shortCode = m.code ?? "";
  // A HikerAPI devolve "" para reel sem legenda — já é a legenda definitiva,
  // não precisa do enrichCaptions da ScrapeCreators.
  const captionText = typeof m.caption_text === "string" ? m.caption_text : "";
  // view_count costuma vir 0 em reels; play_count é o número que o Instagram mostra.
  const views = num(m.play_count) || num(m.view_count);

  return {
    id: String(m.pk ?? m.id ?? shortCode ?? index),
    shortCode,
    thumbnailUrl: str(m.thumbnail_url),
    videoUrl: m.video_url ?? "",
    caption: captionText,
    originalCaption: captionText,
    sourceUrl: shortCode ? `https://www.instagram.com/reel/${shortCode}/` : null,
    views,
    likes: num(m.like_count),
    comments: num(m.comment_count),
    duration: num(m.video_duration),
    owner: m.user?.username ?? fallbackUsername,
    gradient: GRADIENTS[index % GRADIENTS.length],
  };
}

/** Converte um reel da Apify no formato interno do Scale Master. */
export function normalizeApifyReel(
  r: ApifyReel,
  fallbackUsername: string,
  index: number
): InspirationReelPayload {
  return {
    id: r.id,
    shortCode: r.shortCode,
    thumbnailUrl: r.thumbnailUrl,
    videoUrl: r.videoUrl,
    caption: r.originalCaption ?? "",
    originalCaption: r.originalCaption,
    sourceUrl: r.sourceUrl,
    views: r.views,
    likes: r.likes,
    comments: r.comments,
    duration: r.duration,
    owner: r.sourceUsername ?? fallbackUsername,
    gradient: GRADIENTS[index % GRADIENTS.length],
  };
}

/**
 * Complementa legendas ausentes chamando o endpoint de detalhe do post.
 * Custa 1 crédito por reel, então vai só nos mais vistos.
 * Só chama para itens que realmente precisam (originalCaption === null).
 */
async function enrichCaptions(
  reels: InspirationReelPayload[],
  maxEnrichments = 20
): Promise<void> {
  const missing = reels.filter((r) => r.originalCaption === null && r.sourceUrl);
  const toEnrich = missing.sort((a, b) => b.views - a.views).slice(0, maxEnrichments);

  const enrichOne = async (reel: InspirationReelPayload) => {
    try {
      const detail = await fetchPostDetail(reel.sourceUrl!);
      const edges = detail.data?.xdt_shortcode_media?.edge_media_to_caption?.edges;
      if (edges && edges.length > 0) {
        const text = edges[0].node.text;
        reel.originalCaption = text;
        reel.caption = text;
      } else {
        // Endpoint respondeu mas sem legenda → marca como vazia (não null)
        reel.originalCaption = "";
      }
    } catch {
      // Falha no enrichment não quebra a busca — legenda fica null
    }
  };
  // Em grupos de 5: um por um, 20 chamadas podiam passar do tempo do claim.
  for (let i = 0; i < toEnrich.length; i += 5) {
    await Promise.all(toEnrich.slice(i, i + 5).map(enrichOne));
  }
}

// ── Persistência no histórico ─────────────────────────────────────────────────

/** Grava/atualiza o perfil no histórico (scraped_profiles). */
export async function saveToHistory(
  admin: SupabaseClient,
  userId: string,
  username: string,
  reels: InspirationReelPayload[],
  profilePicUrl: string | null,
  fullName: string
): Promise<void> {
  const { error } = await (admin as any).from("scraped_profiles").upsert(
    {
      user_id: userId,
      username,
      full_name: fullName,
      profile_pic_url: profilePicUrl,
      videos_data: reels,
      video_count: reels.length,
      scraped_at: new Date().toISOString(),
    },
    { onConflict: "user_id,username", ignoreDuplicates: false }
  );
  if (error) throw new Error(`scraped_profiles: ${error.message}`);
}

// ── Junção sem repetidos ──────────────────────────────────────────────────────

/**
 * Junta o que já estava salvo com o que acabou de chegar. O novo vence (o link
 * do vídeo antigo vence em horas), mas não apaga legenda nem views que a fonte
 * nova não trouxe.
 */
export function mergeReels(
  saved: InspirationReelPayload[],
  fresh: InspirationReelPayload[]
): InspirationReelPayload[] {
  const byKey = new Map<string, InspirationReelPayload>();
  for (const r of [...saved, ...fresh]) {
    const key = r.shortCode || r.id;
    if (!key) continue;
    const old = byKey.get(key);
    byKey.set(key, !old ? r : {
      ...r,
      videoUrl: r.videoUrl || old.videoUrl,
      thumbnailUrl: r.thumbnailUrl ?? old.thumbnailUrl,
      caption: r.originalCaption === null ? old.caption : r.caption,
      originalCaption: r.originalCaption ?? old.originalCaption,
      views: Math.max(r.views, old.views),
    });
  }
  return [...byKey.values()];
}

// ── Helpers de banco ──────────────────────────────────────────────────────────

async function finish(admin: SupabaseClient, id: string, patch: Record<string, unknown>) {
  await (admin as any)
    .from("inspiration_scrape_searches")
    .update({ ...patch, processing_until: null, updated_at: new Date().toISOString() })
    .eq("id", id);
}

// ── Estado de paginação persistido em run_ids ─────────────────────────────────
// Reaproveitamos a coluna `run_ids` (text[]) para guardar o estado da paginação:
//   run_ids[0] = último max_id processado (cursor)
//   run_ids[1] = páginas já processadas (como string numérica)
//   run_ids[2] = total de reels acumulados (como string numérica)
//   run_ids[3] = pk do perfil na HikerAPI (resolvido na 1ª página)
// Isso evita criar migration nova e mantém compatibilidade com o schema existente.

interface PageState {
  cursor: string | null;
  pagesProcessed: number;
  reelsAccumulated: number;
  userId: string | null;
}

function readPageState(search: SearchRow): PageState {
  return {
    cursor: search.run_ids[0] || null,
    pagesProcessed: Number(search.run_ids[1]) || 0,
    reelsAccumulated: Number(search.run_ids[2]) || 0,
    userId: search.run_ids[3] || null,
  };
}

function writePageState(state: PageState): string[] {
  return [
    state.cursor ?? "",
    String(state.pagesProcessed),
    String(state.reelsAccumulated),
    state.userId ?? "",
  ];
}

// ── Fontes e troca automática ─────────────────────────────────────────────────
// A fonte da busca vive em `fallback_run_ids` (text[], sem migration nova):
//   [0] = fonte atual ("" = a primeira configurada)
//   [1] = id do run da Apify
//   [2] = "1" quando uma fonte anterior já salvou reels DESTA busca
//   [3] = por que as fontes anteriores pararam (vai na mensagem de erro)
//   [4] = "1" quando o usuário escolheu a fonte: só ela é usada, sem troca

export type SourceName = "hiker" | "apify" | "scrapecreators";

export const SOURCE_LABEL: Record<SourceName, string> = {
  hiker: "HikerAPI",
  apify: "Apify",
  scrapecreators: "ScrapeCreators",
};

interface SourceState {
  source: SourceName;
  runId: string;
  keepSaved: boolean;
  reasons: string;
  chosen: boolean;
}

/** Fontes com chave configurada, na ordem de uso. */
export function configuredSources(): SourceName[] {
  const sources: SourceName[] = [];
  if (hikerConfigured()) sources.push("hiker");
  if (apifyConfigured()) sources.push("apify");
  if (process.env.SCRAPECREATORS_API_KEY?.trim()) sources.push("scrapecreators");
  return sources;
}

/** Estado inicial de uma busca presa à fonte que o usuário escolheu. */
export function chosenSourceState(source: SourceName): string[] {
  return writeSourceState({ source, runId: "", keepSaved: false, reasons: "", chosen: true });
}

function readSourceState(search: SearchRow): SourceState | null {
  const [source, runId, keep, reasons, chosen] = search.fallback_run_ids ?? [];
  const current = (source || configuredSources()[0]) as SourceName | undefined;
  if (!current) return null;
  return {
    source: current,
    runId: runId ?? "",
    keepSaved: keep === "1",
    reasons: reasons ?? "",
    chosen: chosen === "1",
  };
}

function writeSourceState(state: SourceState): string[] {
  return [state.source, state.runId, state.keepSaved ? "1" : "", state.reasons, state.chosen ? "1" : ""];
}

/**
 * A fonte atual não consegue continuar: passa a busca para a próxima, ou
 * encerra com erro se não houver outra ou se o usuário escolheu esta. `savedReels` = reels desta busca que
 * já estão no histórico.
 */
async function switchSource(
  admin: SupabaseClient,
  search: SearchRow,
  state: SourceState,
  reason: string,
  savedReels: number
): Promise<AdvanceResult> {
  const sources = configuredSources();
  const next = state.chosen
    ? undefined
    : (sources[sources.indexOf(state.source) + 1] as SourceName | undefined);
  const reasons = [state.reasons, `${SOURCE_LABEL[state.source]}: ${reason}`].filter(Boolean).join("; ");

  if (!next) {
    const message = (state.chosen
      ? `${reasons}. Escolha outra fonte ou use o Automático.`
      : `Nenhuma fonte conseguiu terminar a busca (${reasons}).`) +
      (savedReels > 0 ? ` ${savedReels} reels ficaram salvos no histórico, mas a lista está incompleta.` : "");
    await finish(admin, search.id, {
      status: "error",
      error_message: message,
      finished_at: new Date().toISOString(),
    });
    return { status: "error", error: message };
  }

  console.warn(
    `[inspiration-scrape] @${search.username}: ${SOURCE_LABEL[state.source]} parou (${reason}), seguindo pela ${SOURCE_LABEL[next]}`
  );
  await finish(admin, search.id, {
    // O cursor de uma fonte não serve na outra: a próxima começa do início.
    run_ids: writePageState({ cursor: null, pagesProcessed: 0, reelsAccumulated: savedReels, userId: null }),
    fallback_run_ids: writeSourceState({
      source: next,
      runId: "",
      keepSaved: state.keepSaved || savedReels > 0,
      reasons,
      chosen: false,
    }),
  });
  return { status: "running" };
}

// ── Apify ─────────────────────────────────────────────────────────────────────

/** Inicia o run do perfil inteiro ou acompanha o que já está rodando. */
async function advanceWithApify(
  admin: SupabaseClient,
  search: SearchRow,
  pageState: PageState,
  state: SourceState
): Promise<AdvanceResult> {
  let saved = pageState.reelsAccumulated;
  try {
    if (!state.runId) {
      const runId = await startReelsRun(search.username);
      await finish(admin, search.id, { fallback_run_ids: writeSourceState({ ...state, runId }) });
      return { status: "running" };
    }

    const run = await getReelsRun(state.runId);
    if (["READY", "RUNNING", "TIMING-OUT", "ABORTING"].includes(run.status)) {
      await finish(admin, search.id, {});
      return { status: "running" };
    }

    const items = await listRunReels(run.datasetId, search.username);
    if (items.length === 0) {
      return await switchSource(admin, search, state, "nenhum reel público encontrado", saved);
    }

    const { data: existingProfile } = await (admin as any)
      .from("scraped_profiles")
      .select("videos_data, profile_pic_url, full_name")
      .eq("user_id", search.user_id)
      .eq("username", search.username)
      .maybeSingle();

    const base = state.keepSaved ? ((existingProfile?.videos_data ?? []) as InspirationReelPayload[]) : [];
    const merged = mergeReels(base, items.map((r, i) => normalizeApifyReel(r, search.username, i)));
    await saveToHistory(
      admin,
      search.user_id,
      search.username,
      merged,
      existingProfile?.profile_pic_url ?? null,
      items.find((r) => r.fullName)?.fullName ?? existingProfile?.full_name ?? search.username
    );
    saved = merged.length;

    if (run.status !== "SUCCEEDED" || hitChargeLimit(run, items.length)) {
      await finish(admin, search.id, { reel_count: saved });
      const reason = run.status === "SUCCEEDED" ? "crédito do mês acabou no meio" : `parou no meio (${run.status})`;
      return await switchSource(admin, search, state, reason, saved);
    }

    await finish(admin, search.id, {
      status: "done",
      reel_count: saved,
      error_message: null,
      finished_at: new Date().toISOString(),
    });
    console.log(`[inspiration-scrape] @${search.username}: ${saved} reels salvos (Apify)`);
    return { status: "done", reels: merged };
  } catch (err) {
    if (err instanceof ApifySourceError && !err.temporary) {
      return switchSource(admin, search, state, err.message, saved);
    }
    throw err; // temporário: advanceSearch libera o claim e o próximo poll tenta de novo
  }
}

// ── HikerAPI ──────────────────────────────────────────────────────────────────

/**
 * Uma página da busca via HikerAPI (/v1/user/clips/chunk). Na 1ª página
 * resolve o perfil (/v1/user/by/username). Cursor null = lista completa.
 * Chamado por advanceSearch já com o claim feito.
 */
async function advanceWithHiker(
  admin: SupabaseClient,
  search: SearchRow,
  pageState: PageState,
  state: SourceState,
  nowIso: string
): Promise<AdvanceResult> {
  const fail = async (message: string): Promise<AdvanceResult> => {
    await finish(admin, search.id, { status: "error", error_message: message, finished_at: nowIso });
    return { status: "error", error: message };
  };

  let userId = pageState.userId;
  let profilePicUrl: string | null = null;
  let fullName: string | null = null;

  let items: HikerMedia[];
  let nextCursor: string | null;
  try {
    if (!userId) {
      const user = await hikerUserByUsername(search.username);
      if (user.is_private) {
        return fail(`O perfil @${search.username} é privado — só perfis públicos podem ser buscados.`);
      }
      userId = String(user.pk);
      profilePicUrl = user.profile_pic_url ?? null;
      fullName = user.full_name ?? null;
    }
    ({ items, nextCursor } = await hikerUserClipsChunk(userId, pageState.cursor));
  } catch (err) {
    const status = err instanceof HikerApiError ? err.status : 0;
    if (status === 404) return fail(`Perfil @${search.username} não encontrado.`);
    if (status === 402) return switchSource(admin, search, state, "sem saldo", pageState.reelsAccumulated);
    if (status === 401 || status === 403) {
      return switchSource(admin, search, state, "chave recusada", pageState.reelsAccumulated);
    }
    // Temporário (rede, 429, 5xx) — libera o claim; o próximo poll/cron tenta de novo.
    console.error(
      `[inspiration-scrape] busca ${search.id} (HikerAPI) falhou nesta tentativa:`,
      err instanceof Error ? err.message : String(err)
    );
    await finish(admin, search.id, {});
    return { status: "running" };
  }

  if (nextCursor && nextCursor === pageState.cursor) {
    console.warn(`[inspiration-scrape] @${search.username}: cursor repetido na HikerAPI, encerrando`);
    nextCursor = null;
  }

  // Só reels com vídeo (a lista de clips não traz foto, mas por garantia).
  const newReels = items
    .filter((m) => m.video_url)
    .map((m, i) => normalizeHikerMedia(m, search.username, pageState.reelsAccumulated + i));

  const { data: existingProfile } = await (admin as any)
    .from("scraped_profiles")
    .select("videos_data, profile_pic_url, full_name")
    .eq("user_id", search.user_id)
    .eq("username", search.username)
    .maybeSingle();

  // Busca nova (1ª página) substitui o histórico em vez de somar: um reel
  // apagado do perfil não fica para sempre na lista.
  const existingReels = pageState.pagesProcessed === 0
    ? []
    : ((existingProfile?.videos_data ?? []) as InspirationReelPayload[]);
  const merged = mergeReels(existingReels, newReels);

  const firstUser = items[0]?.user;
  await saveToHistory(
    admin,
    search.user_id,
    search.username,
    merged,
    profilePicUrl ?? firstUser?.profile_pic_url ?? existingProfile?.profile_pic_url ?? null,
    fullName ?? firstUser?.full_name ?? existingProfile?.full_name ?? search.username
  );

  const newState: PageState = {
    cursor: nextCursor,
    pagesProcessed: pageState.pagesProcessed + 1,
    reelsAccumulated: merged.length,
    userId,
  };

  // Fim da lista: sem cursor, ou página vazia (nada mais a devolver).
  if (!nextCursor || items.length === 0) {
    await finish(admin, search.id, {
      status: "done",
      reel_count: merged.length,
      error_message: null,
      finished_at: new Date().toISOString(),
      run_ids: writePageState(newState),
    });
    console.log(
      `[inspiration-scrape] @${search.username}: ${merged.length} reels salvos em ${newState.pagesProcessed} página(s) (HikerAPI)`
    );
    return { status: "done", reels: merged };
  }

  await finish(admin, search.id, { run_ids: writePageState(newState), reel_count: merged.length });
  return { status: "running" };
}

// ── advanceSearch ─────────────────────────────────────────────────────────────

/**
 * Avança uma busca: processa a próxima página de ScrapeCreators.
 * Seguro para chamadas concorrentes (claim atômico).
 *
 * Cada chamada processa UMA página e retorna. O polling/cron chama
 * repetidamente até `more_available === false`.
 */
export async function advanceSearch(
  admin: SupabaseClient,
  searchId: string
): Promise<AdvanceResult> {
  const nowIso = new Date().toISOString();

  // Claim atômico
  const { data: claimed } = await (admin as any)
    .from("inspiration_scrape_searches")
    .update({ processing_until: new Date(Date.now() + CLAIM_MS).toISOString(), updated_at: nowIso })
    .eq("id", searchId)
    .eq("status", "running")
    .or(`processing_until.is.null,processing_until.lt.${nowIso}`)
    .select("id, user_id, username, run_ids, fallback_run_ids, limit_items, status, created_at, updated_at, error_message, reel_count");

  const search = (claimed?.[0] ?? null) as SearchRow | null;

  if (!search) {
    // Não conseguiu o claim: ou já terminou, ou outro processo está avançando.
    const { data: row } = await (admin as any)
      .from("inspiration_scrape_searches")
      .select("status, username, user_id, error_message")
      .eq("id", searchId)
      .maybeSingle();
    if (!row) return { status: "error", error: "Busca não encontrada." };
    if (row.status === "error") return { status: "error", error: row.error_message ?? "Falha na busca." };
    if (row.status === "done") {
      const { data: profile } = await (admin as any)
        .from("scraped_profiles")
        .select("videos_data")
        .eq("user_id", row.user_id)
        .eq("username", row.username)
        .maybeSingle();
      return { status: "done", reels: (profile?.videos_data ?? []) as InspirationReelPayload[] };
    }
    return { status: "running" };
  }

  try {
    // Expiração
    if (Date.now() - new Date(search.created_at).getTime() > SEARCH_EXPIRE_MS) {
      await finish(admin, search.id, {
        status: "error",
        error_message: "A busca expirou sem terminar.",
        finished_at: nowIso,
      });
      return { status: "error", error: "A busca expirou sem terminar." };
    }

    const pageState = readPageState(search);

    // Limite de segurança contra loops
    if (pageState.pagesProcessed >= MAX_PAGES) {
      await finish(admin, search.id, {
        status: "error",
        error_message: `Limite de ${MAX_PAGES} páginas atingido. A coleta pode estar incompleta.`,
        finished_at: nowIso,
      });
      return { status: "error", error: `Limite de ${MAX_PAGES} páginas atingido.` };
    }

    const state = readSourceState(search);
    if (!state) {
      const message = "Nenhuma fonte de busca configurada.";
      await finish(admin, search.id, { status: "error", error_message: message, finished_at: nowIso });
      return { status: "error", error: message };
    }
    if (state.source === "hiker") return await advanceWithHiker(admin, search, pageState, state, nowIso);
    if (state.source === "apify") return await advanceWithApify(admin, search, pageState, state);

    // Chama ScrapeCreators
    let response;
    try {
      response = await fetchUserReels(search.username, pageState.cursor);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);

      // Erros permanentes de conta da ScrapeCreators: sem créditos (402) ou
      // chave inválida (401). Antes caíam no "temporário" abaixo e a busca
      // ficava tentando a cada poll até expirar em 3h, sem dizer o motivo.
      if (msg.includes("HTTP 402") || msg.includes("HTTP 401")) {
        const reason = msg.includes("HTTP 402") ? "sem créditos" : "chave recusada";
        return await switchSource(admin, search, state, reason, pageState.reelsAccumulated);
      }

      // Erros permanentes
      if (msg.includes("HTTP 404") || msg.includes("HTTP 403")) {
        await finish(admin, search.id, {
          status: "error",
          error_message: `Perfil @${search.username} não encontrado ou não é público.`,
          finished_at: nowIso,
        });
        return { status: "error", error: `Perfil não encontrado ou não é público.` };
      }

      // Erro temporário — libera o claim para retentar
      console.error(`[inspiration-scrape] busca ${search.id} falhou nesta tentativa:`, msg);
      await finish(admin, search.id, {});
      return { status: "running" };
    }

    if (!response.success || !Array.isArray(response.items)) {
      console.error(`[inspiration-scrape] resposta inválida para @${search.username}:`, response.status);
      await finish(admin, search.id, {});
      return { status: "running" };
    }

    // Página vazia com more_available = true → inconsistência
    if (response.items.length === 0 && response.paging_info.more_available) {
      console.warn(`[inspiration-scrape] @${search.username}: página vazia mas more_available=true`);
      await finish(admin, search.id, {
        status: "error",
        error_message: "A fonte retornou uma página vazia indicando que há mais conteúdo. Coleta parcial.",
        finished_at: nowIso,
      });
      return { status: "error", error: "Página vazia inesperada. Coleta parcial." };
    }

    // Cursor repetido → loop detectado
    const nextCursor = response.paging_info.max_id;
    if (nextCursor && nextCursor === pageState.cursor) {
      console.warn(`[inspiration-scrape] @${search.username}: cursor repetido, interrompendo`);
      await finish(admin, search.id, {
        status: "error",
        error_message: "Cursor de paginação repetido. Coleta parcial.",
        finished_at: nowIso,
      });
      return { status: "error", error: "Cursor repetido. Coleta parcial." };
    }

    // Normaliza os itens desta página
    const newReels = response.items.map((item, i) =>
      normalizeReelItem(item, search.username, pageState.reelsAccumulated + i)
    );

    // Carrega reels existentes do histórico para merge
    const { data: existingProfile } = await (admin as any)
      .from("scraped_profiles")
      .select("videos_data, profile_pic_url, full_name")
      .eq("user_id", search.user_id)
      .eq("username", search.username)
      .maybeSingle();

    // Busca nova substitui o histórico; os links salvos da vez passada já venceram.
    const startsFresh = pageState.pagesProcessed === 0 && !state.keepSaved && newReels.length > 0;
    const existingReels = startsFresh
      ? []
      : ((existingProfile?.videos_data ?? []) as InspirationReelPayload[]);
    const merged = mergeReels(existingReels, newReels);

    // Extrai info de perfil do primeiro item (se disponível)
    const firstMedia = response.items[0]?.media;
    const profilePicUrl = firstMedia?.owner?.profile_pic_url
      ?? firstMedia?.user?.profile_pic_url
      ?? existingProfile?.profile_pic_url
      ?? null;
    const fullName = firstMedia?.owner?.full_name
      ?? firstMedia?.user?.full_name
      ?? existingProfile?.full_name
      ?? search.username;

    // Salva incrementalmente no histórico
    await saveToHistory(admin, search.user_id, search.username, merged, profilePicUrl, fullName);

    // Atualiza estado de paginação
    const newState: PageState = {
      cursor: nextCursor ?? null,
      pagesProcessed: pageState.pagesProcessed + 1,
      reelsAccumulated: merged.length,
      userId: pageState.userId,
    };

    const moreAvailable = response.paging_info.more_available;

    // VERIFICAÇÃO DUPLA: Se a API diz que não há mais páginas, mas a página
    // atual está cheia (ou quase), pode ser uma inconsistência temporária da
    // API (rate limit, cache stale). Esperamos um pouco e tentamos novamente
    // com o mesmo cursor para confirmar se realmente acabou.
    // Isso evita parar prematuramente em perfis grandes.
    const PAGE_SIZE_THRESHOLD = 10; // Se a página tem >= 10 itens, desconfiamos de "fim"
    let confirmedEnd = !moreAvailable;

    if (!moreAvailable && response.items.length >= PAGE_SIZE_THRESHOLD && pageState.pagesProcessed < MAX_PAGES) {
      console.log(`[inspiration-scrape] @${search.username}: API disse fim mas página tem ${response.items.length} itens. Verificando novamente em 2s...`);
      await new Promise(resolve => setTimeout(resolve, 2000));

      try {
        const recheckResponse = await fetchUserReels(search.username, pageState.cursor);
        if (recheckResponse.success && recheckResponse.items.length > 0) {
          // Ainda tem conteúdo! Não é o fim.
          console.log(`[inspiration-scrape] @${search.username}: Verificação encontrou mais ${recheckResponse.items.length} itens. Continuando...`);
          confirmedEnd = false;
          // Processamos esses novos itens também
          const extraReels = recheckResponse.items.map((item, i) =>
            normalizeReelItem(item, search.username, pageState.reelsAccumulated + response.items.length + i)
          );
          const mergedWithExtra = mergeReels(merged, extraReels);

          // Atualiza estado com o novo cursor da verificação
          const recheckCursor = recheckResponse.paging_info.max_id;
          const recheckMore = recheckResponse.paging_info.more_available;

          // Salva incrementalmente
          await saveToHistory(admin, search.user_id, search.username, mergedWithExtra, profilePicUrl, fullName);

          const newStateAfterRecheck: PageState = {
            cursor: recheckCursor ?? null,
            pagesProcessed: pageState.pagesProcessed + 1, // Conta a página original + esta verificação como progresso
            reelsAccumulated: mergedWithExtra.length,
            userId: pageState.userId,
          };

          if (!recheckMore) {
            // Agora sim, acabou de verdade (ou após a verificação)
            await enrichCaptions(mergedWithExtra);
            if (mergedWithExtra.some((r) => r.originalCaption !== null)) {
              await saveToHistory(admin, search.user_id, search.username, mergedWithExtra, profilePicUrl, fullName);
            }
            const pinnedNote = "Nota: Reels fixados podem não estar incluídos (limitação da fonte).";
            await finish(admin, search.id, {
              status: "done",
              reel_count: mergedWithExtra.length,
              error_message: pinnedNote,
              finished_at: new Date().toISOString(),
              run_ids: writePageState(newStateAfterRecheck),
            });
            console.log(`[inspiration-scrape] @${search.username}: ${mergedWithExtra.length} reels salvos em ${newStateAfterRecheck.pagesProcessed} páginas (após verificação)`);
            return { status: "done", reels: mergedWithExtra };
          } else {
            // Continua rodando com o novo estado
            await finish(admin, search.id, {
              run_ids: writePageState(newStateAfterRecheck),
              reel_count: mergedWithExtra.length,
            });
            return { status: "running" };
          }
        }
      } catch (err) {
        console.warn(`[inspiration-scrape] @${search.username}: Falha na verificação de fim, assumindo fim real.`, err);
        // Em caso de erro na verificação, assumimos que acabou mesmo
      }
    }

    if (confirmedEnd) {
      // Coleta terminou — enriquece legendas ausentes
      await enrichCaptions(merged);

      // Re-salva com legendas enriquecidas
      if (merged.some((r) => r.originalCaption !== null)) {
        await saveToHistory(admin, search.user_id, search.username, merged, profilePicUrl, fullName);
      }

      // Marca como done com aviso sobre reels fixados
      const pinnedNote = "Nota: Reels fixados podem não estar incluídos (limitação da fonte).";
      await finish(admin, search.id, {
        status: "done",
        reel_count: merged.length,
        error_message: pinnedNote,
        finished_at: new Date().toISOString(),
        run_ids: writePageState(newState),
      });

      console.log(
        `[inspiration-scrape] @${search.username}: ${merged.length} reels salvos em ${newState.pagesProcessed} páginas`
      );
      return { status: "done", reels: merged };
    }

    // Mais páginas disponíveis — atualiza estado e retorna running
    await finish(admin, search.id, {
      run_ids: writePageState(newState),
      reel_count: merged.length,
    });

    return { status: "running" };
  } catch (err) {
    // Erro inesperado — libera o claim
    console.error(`[inspiration-scrape] busca ${search.id} falhou:`, err);
    await finish(admin, search.id, {});
    return { status: "running" };
  }
}