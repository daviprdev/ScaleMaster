/**
 * Fila automática do Postar — regras puras (sem banco). docs/fila-automatica.md.
 *
 * Cada conta percorre a mesma sequência de vídeos, um post por vez, no intervalo
 * da fila, e recomeça quando chega ao fim. O vídeo cuja média de views fica
 * abaixo da métrica obrigatória (min_views) sai da sequência; os outros seguem
 * na mesma ordem.
 */

export const H = 60 * 60_000;

/**
 * Horas entre publicar e a leitura de views que entra na média. Post recente tem
 * poucas views e derrubaria vídeo bom; com 20 h o resultado de um dia já decide
 * a fila do dia seguinte (o sync relê a cada 4 h até o 2º dia).
 */
export const MATURE_HOURS = 20;

/** Uma conta não repete o mesmo vídeo antes disso: com poucos vídeos bons, posta menos em vez de repetir no dia. */
export const REPOST_GAP_MS = 24 * H;

export const MAX_MIN_VIEWS = 100_000_000;

/** Métrica digitada/recebida: inteiro de 1 a MAX_MIN_VIEWS; null = inválida. */
export function parseMinViews(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_MIN_VIEWS ? n : null;
}

export interface Judgement {
  /** evaluating = nenhum post com leitura válida ainda. */
  verdict: "evaluating" | "keep" | "cut";
  /** Média de views dos posts que contam; null sem nenhum. */
  avg: number | null;
}

export function judgeVideo(v: { maturePosts: number; matureViews: number }, minViews: number): Judgement {
  const avg = v.maturePosts > 0 ? v.matureViews / v.maturePosts : null;
  if (avg === null) return { verdict: "evaluating", avg };
  return { verdict: avg >= minViews ? "keep" : "cut", avg };
}

/**
 * O vídeo está descartado? Já descartado só volta quando a média alcança a
 * métrica (as views continuam subindo, ou a métrica baixou) — falta de leitura
 * não o traz de volta.
 */
export function isCut(judgement: Judgement, wasCut: boolean): boolean {
  if (judgement.verdict === "evaluating") return wasCut;
  return judgement.verdict === "cut";
}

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
}

export interface VideoUse {
  accountId: string;
  videoId: string;
  at: number;
}

export interface PlanInput {
  accounts: PlanAccount[];
  /** Sequência inteira, inclusive os vídeos fora da fila (dão a posição de onde continuar). */
  sequence: { id: string; position: number }[];
  activeIds: ReadonlySet<string>;
  /** Posts da fila nas últimas 24 h e agendados. */
  recent: VideoUse[];
  intervalMs: number;
  /** Espaço entre contas que entram ou estão atrasadas. */
  staggerMs: number;
  now: number;
  /** Início configurado (ms). */
  startsAt: number;
  /** Contas que já estavam na fila: a próxima começa num vídeo diferente. */
  enrolledCount: number;
}

export interface PlannedPost {
  accountId: string;
  videoId: string;
  at: number;
}

/**
 * Um post por conta sem nada em voo:
 *  - horário: último post + intervalo (o relógio da conta não escorrega com o
 *    cron); conta nova ou atrasada entra a partir de agora, espaçada das outras;
 *  - vídeo: o seguinte na sequência depois do último da conta. Conta nova começa
 *    um vídeo à frente da anterior, para a mesma mídia não sair em todas juntas;
 *  - pula o vídeo que a conta postou há menos de 24 h e, se houver outro, o que
 *    sai em outra conta na mesma janela (depois de cortes, contas que estavam
 *    separadas podem cair no mesmo vídeo);
 *  - só restam vídeos postados há menos de 24 h: espera o primeiro completar.
 *    Se isso passa do próximo intervalo, não agenda ainda — a fila pode mudar.
 */
export function planNextPosts(input: PlanInput): PlannedPost[] {
  const active = input.sequence
    .filter((v) => input.activeIds.has(v.id))
    .sort((a, b) => a.position - b.position);
  if (!active.length) return [];
  const positionOf = new Map(input.sequence.map((v) => [v.id, v.position]));

  const uses = input.recent.slice();
  const base = Math.max(input.now, input.startsAt);
  const out: PlannedPost[] = [];
  let queued = 0;
  let newcomers = 0;

  for (const account of input.accounts) {
    if (account.inflight > 0) continue;

    const own = account.lastAt === null ? null : account.lastAt + input.intervalMs;
    const onClock = own !== null && own >= input.now;
    let at = onClock ? own : base + queued * input.staggerMs;

    let start: number;
    const lastPosition = account.lastVideoId ? positionOf.get(account.lastVideoId) : undefined;
    if (lastPosition !== undefined) {
      start = active.findIndex((v) => v.position > lastPosition);
      if (start < 0) start = 0;
    } else {
      start = (input.enrolledCount + newcomers++) % active.length;
    }
    const order = [...active.slice(start), ...active.slice(0, start)];

    const freeAt = (videoId: string) =>
      uses.reduce(
        (max, u) => (u.accountId === account.id && u.videoId === videoId ? Math.max(max, u.at + REPOST_GAP_MS) : max),
        -Infinity,
      );
    const collides = (videoId: string) =>
      uses.some((u) => u.accountId !== account.id && u.videoId === videoId && Math.abs(u.at - at) < input.intervalMs / 2);

    const free = order.filter((v) => freeAt(v.id) <= at);
    let video = free.find((v) => !collides(v.id)) ?? free[0];
    if (!video) {
      video = order.reduce((best, v) => (freeAt(v.id) < freeAt(best.id) ? v : best));
      at = freeAt(video.id);
      if (at > base + input.intervalMs) continue;
    }

    if (!onClock) queued++;
    out.push({ accountId: account.id, videoId: video.id, at });
    uses.push({ accountId: account.id, videoId: video.id, at });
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
