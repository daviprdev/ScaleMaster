/**
 * Fila automática do Postar — regras puras (sem banco). docs/fila-automatica.md.
 *
 * Cada conta alterna entre todos os vídeos ativos, sem fim. Vídeo só sai da fila
 * quando o dono o desliga na aba Fila.
 */

export const H = 60 * 60_000;

/**
 * Horas entre publicar e a leitura de views que entra na média mostrada na aba
 * Fila: post recém-publicado, ainda com poucas views, não puxa a média para baixo.
 * Medido em 247 posts (24 e 25/12/2026): com 6 h o post já tem 83% das views.
 */
export const MATURE_HOURS = 6;

/**
 * distribute_campaigns.min_views preenchida marca a campanha como fila automática.
 * decisão: o valor não é usado para nada (era a métrica obrigatória, até
 * 28/12/2026); reaproveitar a coluna evita migration.
 */
export const AUTO_QUEUE_MARK = 1;

// ---------------------------------------------------------------------------
// Próximo post de cada conta
// ---------------------------------------------------------------------------

export interface PlanAccount {
  id: string;
  /** Posts pendentes/publicando na fila. */
  inflight: number;
  /** Horário do último post (ms); null = conta nova na fila. */
  lastAt: number | null;
  lastVideoId: string | null;
  /** Última vez que a conta postou cada vídeo por esta fila (ms). */
  used: ReadonlyMap<string, number>;
}

/** Vídeo ativo na fila. */
export interface PlanVideo {
  id: string;
  position: number;
}

export interface VideoUse {
  accountId: string;
  videoId: string;
  at: number;
}

export interface PlanInput {
  accounts: PlanAccount[];
  videos: PlanVideo[];
  /** Posts da fila no último intervalo e agendados. */
  recent: VideoUse[];
  intervalMs: number;
  /** Espaço entre contas que entram ou estão atrasadas. */
  staggerMs: number;
  now: number;
  /** Início configurado (ms). */
  startsAt: number;
}

export interface PlannedPost {
  accountId: string;
  videoId: string;
  at: number;
}

/**
 * Um post por conta sem nada em voo.
 *
 * Horário: último post + intervalo (o relógio da conta não escorrega com o
 * cron); conta nova ou atrasada entra a partir de agora, espaçada das outras.
 *
 * Vídeo: o que a conta postou há mais tempo (nunca postado vem antes; empate, a
 * sequência da fila), então ela passa por todos antes de repetir. No mesmo
 * horário contas diferentes postam vídeos diferentes, e o último da conta só
 * repete em seguida se for o único ativo.
 */
export function planNextPosts(input: PlanInput): PlannedPost[] {
  const videos = input.videos.slice().sort((a, b) => a.position - b.position);
  if (!videos.length) return [];

  // Postagens do mesmo vídeo num intervalo: 1; mais só quando há mais contas do que vídeos.
  const limit = Math.ceil(input.accounts.length / videos.length);
  const slots = new Map<string, number>();
  const slotKey = (videoId: string, at: number) =>
    `${videoId}:${Math.floor((at - input.startsAt) / input.intervalMs)}`;
  const occupy = (videoId: string, at: number) => {
    const key = slotKey(videoId, at);
    slots.set(key, (slots.get(key) ?? 0) + 1);
  };
  for (const u of input.recent) occupy(u.videoId, u.at);

  const base = Math.max(input.now, input.startsAt);
  const out: PlannedPost[] = [];
  let queued = 0;

  for (const account of input.accounts) {
    if (account.inflight > 0) continue;

    const own = account.lastAt === null ? null : account.lastAt + input.intervalMs;
    const onClock = own !== null && own >= input.now;
    const at = onClock ? own : base + queued * input.staggerMs;
    if (!onClock) queued++;

    const options = videos.length > 1 ? videos.filter((v) => v.id !== account.lastVideoId) : videos;
    const busy = (v: PlanVideo) => slots.get(slotKey(v.id, at)) ?? 0;
    const lastUse = (v: PlanVideo) => account.used.get(v.id) ?? -Infinity;
    // Todos ocupados nesse horário: vale o menos ocupado.
    const fewest = Math.min(...options.map(busy));
    const video = options
      .filter((v) => busy(v) < limit || busy(v) === fewest)
      .reduce((best, v) => (lastUse(v) < lastUse(best) ? v : best));

    occupy(video.id, at);
    out.push({ accountId: account.id, videoId: video.id, at });
  }
  return out;
}

/** Espaço automático entre contas: cabe dentro de um intervalo, no máximo 5 min. */
export function autoStaggerMs(accountCount: number, intervalMs: number): number {
  return accountCount > 1 ? Math.min(5 * 60_000, Math.floor((intervalMs * 0.9) / (accountCount - 1))) : 0;
}

export function queueIntervalMs(postsPerDay: number): number {
  return Math.max(1, Math.floor((24 * 60) / Math.max(1, postsPerDay))) * 60_000;
}
