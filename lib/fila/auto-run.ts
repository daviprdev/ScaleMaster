/**
 * Fila automática do Postar — motor (banco). Regras em ./auto e
 * docs/fila-automatica.md.
 *
 * Uma rodada de uma fila: põe os vídeos novos da pasta em teste, no fim da
 * sequência, descarta (ou devolve) vídeos pela métrica, tira da frente os posts agendados
 * de vídeo fora da fila e cria o próximo post de cada conta sem nada em voo —
 * inclusive das contas novas da pasta de contas.
 *
 * Chamado pelo cron /api/cron/fila-automatica e, na hora, por quem muda a fila
 * (criar, editar, retomar, ligar/desligar vídeo). syncing_at é a trava: duas
 * rodadas da mesma fila nunca correm juntas.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAutoCaption, type AutoCaptionType } from "@/lib/auto-captions";
import { normalizeCaptionMode, resolveCaption } from "@/lib/reel-captions";
import { normalizeProcessingMode } from "@/lib/video-processing";
import { fetchAllRows } from "@/lib/video-history";
import { findAccountsBusyElsewhere } from "./load";
import {
  H,
  MATURE_HOURS,
  TEST_POSTS,
  UNREAD_HOURS,
  autoStaggerMs,
  isCut,
  judgeVideo,
  planNextPosts,
  queueIntervalMs,
  type PlanVideo,
  type VideoUse,
} from "./auto";

export const AUTO_SQL_FILE = "supabase/fila_automatica.sql";

/** Trava esquecida (Worker morto no meio) vale por esse tempo. */
const LEASE_MS = 3 * 60_000;
const IN_CHUNK = 150;

export interface AutoCampaign {
  id: string;
  user_id: string;
  status: string | null;
  min_views: number;
  account_ids: string[] | null;
  enrolled_account_ids: string[] | null;
  account_folder_ids: string[] | null;
  starts_at: string | null;
  video_folder_id: string;
  video_count: number;
  posts_per_day: number;
  captions: string[] | null;
  auto_caption_enabled: boolean | null;
  auto_caption_type: string | null;
  caption_mode: string | null;
  caption_strip_hashtags: boolean | null;
  caption_strip_mentions: boolean | null;
  account_stagger_seconds: number | null;
  video_processing_mode: string | null;
  share_to_feed: boolean | null;
  use_proxy_pool: boolean | null;
}

export interface AutoVideoRow {
  video_id: string;
  position: number;
  paused_at: string | null;
  cut_at: string | null;
  cut_avg: number | string | null;
  cut_posts: number | null;
  count_from: string | null;
  posts: number | string;
  views: number | string;
  mature_posts: number | string;
  mature_views: number | string;
  test_posts: number | string;
  test_accounts: number | string;
}

interface AccountClockRow {
  account_id: string;
  inflight: number | string;
  last_at: string | null;
  last_video_id: string | null;
}

interface AccountRow {
  id: string;
  folder_id: string | null;
  is_active: boolean | null;
  health_status: string | null;
}

interface FolderVideo {
  id: string;
  public_url: string | null;
  caption: string | null;
  queue_paused_at: string | null;
}

export interface AutoRunResult {
  created: number;
  cut: number;
  returned: number;
  newAccounts: number;
  newVideos: number;
  /** true = outra rodada desta fila estava em andamento. */
  busy: boolean;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return (res.data ?? []) as T;
}

/** Sequência da fila com os números de cada vídeo (paginado: a pasta pode passar de 1000). */
export function loadAutoVideos(admin: SupabaseClient, campaignId: string): Promise<AutoVideoRow[]> {
  const unreadSince = new Date(Date.now() - UNREAD_HOURS * H).toISOString();
  return fetchAllRows<AutoVideoRow>((from, to) =>
    admin
      .rpc("fila_auto_videos", {
        p_campaign_id: campaignId,
        p_mature_hours: MATURE_HOURS,
        p_window: TEST_POSTS,
        p_unread_since: unreadSince,
      })
      .order("position", { ascending: true })
      .order("video_id", { ascending: true })
      .range(from, to),
  );
}

/** Contas conectadas do usuário que pertencem à fila: as da(s) pasta(s) e as escolhidas uma a uma. */
export async function loadMemberAccounts(
  admin: SupabaseClient,
  campaign: Pick<AutoCampaign, "user_id" | "account_ids" | "account_folder_ids">,
): Promise<AccountRow[]> {
  const rows = await fetchAllRows<AccountRow>((from, to) =>
    admin
      .from("instagram_accounts")
      .select("id, folder_id, is_active, health_status")
      .eq("user_id", campaign.user_id)
      .not("meta_access_token", "is", null)
      .not("ig_business_account_id", "is", null)
      .order("connected_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  const picked = new Set(campaign.account_ids ?? []);
  const folders = new Set(campaign.account_folder_ids ?? []);
  return rows.filter((a) => picked.has(a.id) || (!!a.folder_id && folders.has(a.folder_id)));
}

/**
 * Apaga posts ainda não começados da fila (sem container na Meta). A rodada
 * seguinte recria no horário certo, com o vídeo e a configuração de agora.
 */
export async function dropPendingPosts(
  admin: SupabaseClient,
  campaignId: string,
  videoId?: string,
): Promise<void> {
  let q = admin
    .from("scheduled_posts")
    .delete()
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .is("creation_id", null);
  if (videoId) q = q.eq("video_id", videoId);
  const { error } = await q;
  if (error) throw new Error(`posts pendentes: ${error.message}`);
}

/** Roda uma fila automática ativa. Lança em erro de banco (o cron tenta de novo em 2 min). */
export async function runAutoCampaign(
  admin: SupabaseClient,
  campaignId: string,
  opts: { /** Criação: as contas escolhidas entram mesmo se já postam por outra fila. */ creating?: boolean } = {},
): Promise<AutoRunResult> {
  const result: AutoRunResult = { created: 0, cut: 0, returned: 0, newAccounts: 0, newVideos: 0, busy: false };
  const now = Date.now();

  const { data: claimed, error: claimErr } = await admin
    .from("distribute_campaigns")
    .update({ syncing_at: new Date(now).toISOString() })
    .eq("id", campaignId)
    .eq("status", "active")
    .not("min_views", "is", null)
    .or(`syncing_at.is.null,syncing_at.lt.${new Date(now - LEASE_MS).toISOString()}`)
    .select("*");
  if (claimErr) throw new Error(`trava da fila: ${claimErr.message}`);
  const campaign = (claimed ?? [])[0] as AutoCampaign | undefined;
  if (!campaign) return { ...result, busy: true };

  try {
    await run(admin, campaign, now, opts.creating === true, result);
    return result;
  } finally {
    await admin.from("distribute_campaigns").update({ syncing_at: null }).eq("id", campaignId);
  }
}

async function run(
  admin: SupabaseClient,
  campaign: AutoCampaign,
  now: number,
  creating: boolean,
  result: AutoRunResult,
): Promise<void> {
  const nowIso = new Date(now).toISOString();

  const [folderVideos, initialRows, members] = await Promise.all([
    fetchAllRows<FolderVideo>((from, to) =>
      admin
        .from("videos_library")
        .select("id, public_url, caption, queue_paused_at")
        .eq("folder_id", campaign.video_folder_id)
        .eq("user_id", campaign.user_id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    loadAutoVideos(admin, campaign.id),
    loadMemberAccounts(admin, campaign),
  ]);
  let rows = initialRows;
  const videoById = new Map(folderVideos.map((v) => [v.id, v]));

  // ── Vídeos novos da pasta entram no fim (fila com "Todos" os vídeos) ──
  if (campaign.video_count === -1) {
    const known = new Set(rows.map((r) => r.video_id));
    const fresh = folderVideos.filter((v) => !known.has(v.id));
    if (fresh.length) {
      const last = rows.reduce((max, r) => Math.max(max, r.position), -1);
      const { error } = await admin.from("fila_videos").upsert(
        fresh.map((v, i) => ({ campaign_id: campaign.id, video_id: v.id, position: last + 1 + i })),
        { onConflict: "campaign_id,video_id", ignoreDuplicates: true },
      );
      if (error) throw new Error(`vídeos novos: ${error.message}`);
      result.newVideos = fresh.length;
      rows = await loadAutoVideos(admin, campaign.id);
    }
  }

  // ── Contas: quem está na fila, quem entra agora ──
  const enrolled = new Set(campaign.enrolled_account_ids ?? []);
  const healthy = members.filter((a) => a.health_status !== "error");
  let fresh = healthy.filter((a) => !enrolled.has(a.id));
  if (fresh.length && !creating) {
    const busy = await findAccountsBusyElsewhere(admin, campaign.user_id, fresh.map((a) => a.id), {
      source: "postar",
      id: campaign.id,
    });
    fresh = fresh.filter((a) => !busy.has(a.id));
  }
  if (fresh.length) {
    // Conta recém-conectada nasce inativa no banco: entrar na fila a ativa (o
    // sync de métricas e o monitor só leem conta ativa). Conta que já estava na
    // fila e foi desativada pelo dono fica parada.
    const inactive = fresh.filter((a) => a.is_active !== true).map((a) => a.id);
    for (const ids of chunk(inactive, IN_CHUNK)) {
      const { error } = await admin
        .from("instagram_accounts")
        .update({ is_active: true })
        .eq("user_id", campaign.user_id)
        .in("id", ids);
      if (error) throw new Error(`ativar contas novas: ${error.message}`);
    }
    const { error } = await admin
      .from("distribute_campaigns")
      .update({ enrolled_account_ids: [...enrolled, ...fresh.map((a) => a.id)] })
      .eq("id", campaign.id);
    if (error) throw new Error(`matrícula de contas: ${error.message}`);
    result.newAccounts = fresh.length;
  }
  const freshIds = new Set(fresh.map((a) => a.id));
  const accounts = healthy.filter((a) => freshIds.has(a.id) || (enrolled.has(a.id) && a.is_active === true));

  // ── Métrica: descarta e devolve vídeos ──
  const active = new Map<string, PlanVideo>();
  for (const r of rows) {
    const judgement = judgeVideo(
      { maturePosts: Number(r.mature_posts), matureViews: Number(r.mature_views) },
      campaign.min_views,
      accounts.length,
    );
    const cut = isCut(judgement, !!r.cut_at);
    if (cut !== !!r.cut_at) {
      const { error } = await admin
        .from("fila_videos")
        .update(
          cut
            ? { cut_at: nowIso, cut_avg: judgement.avg, cut_posts: Number(r.mature_posts) }
            : { cut_at: null, cut_avg: null, cut_posts: null },
        )
        .eq("campaign_id", campaign.id)
        .eq("video_id", r.video_id);
      if (error) throw new Error(`descarte de vídeo: ${error.message}`);
      if (cut) result.cut++;
      else result.returned++;
    }
    const video = videoById.get(r.video_id);
    if (!cut && !r.paused_at && video?.public_url && !video.queue_paused_at && captionFor(campaign, video) !== null) {
      active.set(r.video_id, {
        id: r.video_id,
        position: r.position,
        approved: judgement.verdict === "keep",
        avg: judgement.avg,
        tested: Number(r.test_posts),
        testedAccounts: Number(r.test_accounts),
        countFrom: r.count_from ? Date.parse(r.count_from) : null,
      });
    }
  }

  // ── Posts agendados de vídeo ou conta fora da fila saem da frente ──
  const accountIds = new Set(accounts.map((a) => a.id));
  const pending = await fetchAllRows<{ id: string; account_id: string; video_id: string | null }>((from, to) =>
    admin
      .from("scheduled_posts")
      .select("id, account_id, video_id")
      .eq("campaign_id", campaign.id)
      .eq("status", "pending")
      .is("creation_id", null)
      .order("id", { ascending: true })
      .range(from, to),
  );
  const stale = pending
    .filter((p) => !p.video_id || !active.has(p.video_id) || !accountIds.has(p.account_id))
    .map((p) => p.id);
  for (const ids of chunk(stale, IN_CHUNK)) {
    const { error } = await admin.from("scheduled_posts").delete().in("id", ids).eq("status", "pending").is("creation_id", null);
    if (error) throw new Error(`posts fora da fila: ${error.message}`);
  }

  if (!active.size || !accounts.length) return;

  // ── Próximo post de cada conta ──
  const intervalMs = queueIntervalMs(campaign.posts_per_day);
  const [clockRes, recent] = await Promise.all([
    admin.rpc("fila_auto_contas", { p_campaign_id: campaign.id }).limit(1000),
    fetchAllRows<{ account_id: string; video_id: string; scheduled_at: string }>((from, to) =>
      admin
        .from("scheduled_posts")
        .select("account_id, video_id, scheduled_at")
        .eq("campaign_id", campaign.id)
        .in("status", ["pending", "publishing", "published"])
        .not("video_id", "is", null)
        .gte("scheduled_at", new Date(now - intervalMs).toISOString())
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const clocks = new Map(must<AccountClockRow[]>(clockRes, "relógio das contas").map((c) => [c.account_id, c]));

  // O que cada conta que vai receber post já postou por esta fila.
  const due = accounts.filter((a) => Number(clocks.get(a.id)?.inflight ?? 0) === 0).map((a) => a.id);
  if (!due.length) return;
  const usedBy = new Map<string, Map<string, number>>();
  for (const ids of chunk(due, IN_CHUNK)) {
    const res = await admin.rpc("fila_auto_usos", { p_campaign_id: campaign.id, p_account_ids: ids });
    for (const r of must<{ account_id: string; used: Record<string, number> }[]>(res, "histórico das contas")) {
      usedBy.set(r.account_id, new Map(Object.entries(r.used).map(([id, at]) => [id, Number(at)])));
    }
  }

  const planned = planNextPosts({
    accounts: accounts.map((a) => {
      const c = clocks.get(a.id);
      return {
        id: a.id,
        inflight: Number(c?.inflight ?? 0),
        lastAt: c?.last_at ? Date.parse(c.last_at) : null,
        lastVideoId: c?.last_video_id ?? null,
        used: usedBy.get(a.id) ?? new Map(),
      };
    }),
    videos: [...active.values()],
    recent: recent.map((p): VideoUse => ({ accountId: p.account_id, videoId: p.video_id, at: Date.parse(p.scheduled_at) })),
    intervalMs,
    staggerMs: campaign.account_stagger_seconds
      ? campaign.account_stagger_seconds * 1000
      : autoStaggerMs(accounts.length, intervalMs),
    now,
    startsAt: campaign.starts_at ? Date.parse(campaign.starts_at) : now,
  });

  const captionMode = normalizeCaptionMode(campaign.caption_mode);
  const posts = planned.map((p) => {
    const video = videoById.get(p.videoId)!;
    return {
      user_id: campaign.user_id,
      account_id: p.accountId,
      video_id: p.videoId,
      video_url: video.public_url,
      caption: captionFor(campaign, video) ?? "",
      caption_mode: captionMode,
      scheduled_at: new Date(p.at).toISOString(),
      status: "pending",
      campaign_id: campaign.id,
      video_processing_mode: normalizeProcessingMode(campaign.video_processing_mode),
      share_to_feed: typeof campaign.share_to_feed === "boolean" ? campaign.share_to_feed : null,
      use_proxy_pool: campaign.use_proxy_pool ?? false,
    };
  });
  for (const part of chunk(posts, 500)) {
    const { error } = await admin.from("scheduled_posts").insert(part);
    if (error) throw new Error(`criar posts: ${error.message}`);
    result.created += part.length;
  }
}

/**
 * Legenda do post pela configuração da fila (original, do pool, automática ou
 * nenhuma). null = passa do limite da Meta: o vídeo fica de fora, sem corte.
 */
export function captionFor(
  campaign: Pick<
    AutoCampaign,
    "captions" | "auto_caption_enabled" | "auto_caption_type" | "caption_mode" | "caption_strip_hashtags" | "caption_strip_mentions"
  >,
  video: { caption: string | null },
): string | null {
  const pool = (campaign.captions ?? []).filter((c) => c.trim());
  const customCaption = campaign.auto_caption_enabled
    ? getAutoCaption((campaign.auto_caption_type ?? "curiosidades-gerais") as AutoCaptionType)
    : pool.length
      ? pool[Math.floor(Math.random() * pool.length)]
      : "";
  const resolved = resolveCaption({
    mode: normalizeCaptionMode(campaign.caption_mode),
    originalCaption: video.caption,
    customCaption,
    stripHashtags: campaign.caption_strip_hashtags === true,
    stripMentions: campaign.caption_strip_mentions === true,
  });
  return resolved.validation.valid ? resolved.caption : null;
}
