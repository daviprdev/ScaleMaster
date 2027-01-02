/**
 * Aba Fila — cálculos puros (sem banco), compartilhados pela rota, pela tela
 * e pelo publish-scheduled. Regras em docs/fila-pausa.md.
 */

import type { FilaSummary, FilaVideo } from "./types";

// ---------------------------------------------------------------------------
// Números por vídeo
// ---------------------------------------------------------------------------

/** Post publicado de uma fila da pasta: só o que a conta precisa. */
export interface FilaPost {
  videoId: string | null;
  /** Leitura mais recente; null = ainda sem leitura (conta como 0). */
  views: number | null;
}

export interface FilaVideoInput {
  id: string;
  publicUrl: string | null;
  caption: string | null;
  createdAt: string | null;
  pausedAt: string | null;
}

/**
 * Posts, views e média (views ÷ posts) de cada vídeo da pasta, e o resumo das
 * filas. A média é a conta simples, igual à do print de referência: post ainda
 * sem leitura entra com 0. O resumo conta todos os posts das filas, inclusive
 * de vídeo que já saiu da pasta.
 */
export function aggregateFila(
  videos: FilaVideoInput[],
  posts: FilaPost[],
): { videos: FilaVideo[]; summary: FilaSummary } {
  const byVideo = new Map<string, { posts: number; views: number }>();
  let totalViews = 0;
  for (const p of posts) {
    const views = p.views != null && Number.isFinite(p.views) ? Math.max(0, p.views) : 0;
    totalViews += views;
    if (!p.videoId) continue;
    const acc = byVideo.get(p.videoId) ?? { posts: 0, views: 0 };
    acc.posts++;
    acc.views += views;
    byVideo.set(p.videoId, acc);
  }

  const rows: FilaVideo[] = videos.map((v) => {
    const s = byVideo.get(v.id) ?? { posts: 0, views: 0 };
    return {
      id: v.id,
      publicUrl: v.publicUrl,
      caption: v.caption,
      createdAt: v.createdAt,
      posts: s.posts,
      views: s.views,
      avgViews: s.posts > 0 ? s.views / s.posts : null,
      pausedAt: v.pausedAt,
    };
  });

  return {
    videos: rows,
    summary: {
      posts: posts.length,
      views: totalViews,
      avgViews: posts.length > 0 ? totalViews / posts.length : null,
      videos: rows.length,
      paused: rows.filter((r) => r.pausedAt).length,
    },
  };
}

/**
 * Ordem da lista, como no print de referência: menos views primeiro. Vídeo sem
 * post nenhum não tem número para comparar e fica no fim, do mais novo na
 * pasta para o mais antigo. Empate desfeito pelo id (ordem estável).
 */
export function sortFilaVideos(videos: FilaVideo[]): FilaVideo[] {
  const created = (v: FilaVideo) => (v.createdAt ? Date.parse(v.createdAt) || 0 : 0);
  return videos.slice().sort((a, b) => {
    const aEmpty = a.posts === 0;
    const bEmpty = b.posts === 0;
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    if (aEmpty) return created(b) - created(a) || a.id.localeCompare(b.id);
    return a.views - b.views || a.id.localeCompare(b.id);
  });
}

/** Ordens que o dono escolhe na aba: média por post, views ou posts, da maior ou da menor. */
export type FilaOrder = "avg-asc" | "avg-desc" | "views-asc" | "views-desc" | "posts-asc" | "posts-desc";

/**
 * Lista na ordem escolhida. Vídeo sem média (ou sem post, nas views) não tem
 * número para comparar e fica no fim dos dois jeitos; em "menos posts", o que
 * ainda não postou vem primeiro. Empate mantém a ordem recebida.
 */
export function orderFila<T extends Pick<FilaVideo, "posts" | "views" | "avgViews">>(videos: T[], order: FilaOrder): T[] {
  const [field, way] = order.split("-") as ["avg" | "views" | "posts", "asc" | "desc"];
  const value = (v: T): number | null =>
    field === "avg" ? v.avgViews : field === "posts" ? v.posts : v.posts > 0 ? v.views : null;
  return videos.slice().sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return way === "asc" ? x - y : y - x;
  });
}

// ---------------------------------------------------------------------------
// Post vencido de vídeo pausado → troca de vídeo (publish-scheduled)
// ---------------------------------------------------------------------------

export interface SwapCandidate {
  id: string;
  video_id: string | null;
}

/**
 * Com quem o post vencido de vídeo pausado troca de vídeo: os posts pendentes
 * POSTERIORES da mesma conta na mesma campanha, do mais distante para o mais
 * próximo (`later` já vem nessa ordem). Fica o primeiro com vídeo ativo que não
 * esteja saindo em outra conta da campanha na mesma hora (`busy` — mesmo vídeo
 * em várias contas na mesma janela é o padrão que a Meta suprime); sem nenhum
 * assim, o primeiro com vídeo ativo. null = nada para trocar (o post é cancelado).
 */
export function pickSwapTarget<T extends SwapCandidate>(
  later: T[],
  paused: ReadonlySet<string>,
  busy: ReadonlySet<string>,
): T | null {
  const active = later.filter((p) => p.video_id && !paused.has(p.video_id));
  return active.find((p) => !busy.has(p.video_id!)) ?? active[0] ?? null;
}
