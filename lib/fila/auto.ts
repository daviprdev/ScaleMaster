/**
 * Fila automática do Postar — regras puras (sem banco). docs/fila-automatica.md.
 *
 * Cada vídeo passa por um teste: TEST_POSTS postagens em contas diferentes, uma
 * por intervalo. Medidas as postagens, a média de views decide: abaixo da
 * métrica obrigatória (min_views) sai da fila; igual ou acima, fica. Depois do
 * teste as contas alternam só entre os aprovados.
 */

export const H = 60 * 60_000;

/**
 * Horas entre publicar e a leitura de views que entra na média. Medido em 247
 * posts do dono acompanhados por ~30 h (24 e 25/12/2026): com 6 h o post já tem
 * 83% das views (com 2 h, 62%). O sync relê a cada 4 h depois de 6 h, então o
 * post entra na média entre 6 e 10 h depois de sair.
 */
export const MATURE_HOURS = 6;

/** Postagens do teste de um vídeo; a média usa sempre as TEST_POSTS medidas mais recentes. */
export const TEST_POSTS = 20;

/** Piso do teste em fila com poucas contas (o vídeo repete nelas). */
export const MIN_TEST_POSTS = 5;

/**
 * Post publicado há mais que isso e ainda sem leitura válida (apagado no
 * Instagram, conta com erro) deixa de contar no teste: outra conta posta no lugar.
 */
export const UNREAD_HOURS = 24;

/** Postagens que um vídeo precisa ter medidas para ser julgado: 20, ou uma por conta quando a fila tem menos. */
export function testPosts(accountCount: number): number {
  return Math.min(TEST_POSTS, Math.max(MIN_TEST_POSTS, accountCount));
}

export const MAX_MIN_VIEWS = 100_000_000;

/** Métrica digitada/recebida: inteiro de 1 a MAX_MIN_VIEWS; null = inválida. */
export function parseMinViews(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_MIN_VIEWS ? n : null;
}

export interface Judgement {
  /** evaluating = teste incompleto: ainda não decide. */
  verdict: "evaluating" | "keep" | "cut";
  /** Média de views das postagens que contam; null sem nenhuma. */
  avg: number | null;
}

/** Postagens que contam: as TEST_POSTS mais recentes com leitura feita MATURE_HOURS depois de publicar. */
export interface Measured {
  maturePosts: number;
  matureViews: number;
}

/** accountCount = contas postando pela fila agora. */
export function judgeVideo(v: Measured, minViews: number, accountCount: number): Judgement {
  const avg = v.maturePosts > 0 ? v.matureViews / v.maturePosts : null;
  if (avg === null || v.maturePosts < testPosts(accountCount)) return { verdict: "evaluating", avg };
  return { verdict: avg >= minViews ? "keep" : "cut", avg };
}

/**
 * O vídeo está descartado? Já descartado só volta quando a média alcança a
 * métrica (as views continuam subindo, ou a métrica baixou) — falta de posts medidos
 * não o traz de volta.
 */
export function isCut(judgement: Judgement, wasCut: boolean): boolean {
  if (judgement.verdict === "evaluating") return wasCut;
  return judgement.verdict === "cut";
}

/** Ordem da fila: aprovados pela média (maior primeiro), depois os que estão em teste, na sequência. */
export function compareQueue(
  a: { approved: boolean; avg: number | null; position: number },
  b: { approved: boolean; avg: number | null; position: number },
): number {
  if (a.approved !== b.approved) return a.approved ? -1 : 1;
  return (a.approved ? (b.avg ?? 0) - (a.avg ?? 0) : 0) || a.position - b.position;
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
  /** Última vez que a conta postou cada vídeo por esta fila (ms). */
  used: ReadonlyMap<string, number>;
}

/** Vídeo ativo na fila. */
export interface PlanVideo {
  id: string;
  position: number;
  approved: boolean;
  avg: number | null;
  /** Postagens do teste já feitas ou agendadas, e em quantas contas. */
  tested: number;
  testedAccounts: number;
  /** Religado à mão: o teste recomeça aqui (ms). */
  countFrom: number | null;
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
 * Vídeo, nesta ordem:
 *  1. em teste, na sequência, que a conta ainda não postou — uma postagem por
 *     intervalo de cada vídeo, então contas diferentes postam vídeos diferentes;
 *  2. fila com menos contas que o teste: em teste, repetindo na conta;
 *  3. o aprovado (ou já testado, esperando a medição) que a conta postou há mais
 *     tempo: ela alterna entre todos antes de repetir;
 *  4. sobrou só vídeo em teste já ocupado nesse horário: o menos ocupado.
 */
export function planNextPosts(input: PlanInput): PlannedPost[] {
  const videos = input.videos.slice().sort(compareQueue);
  if (!videos.length) return [];

  const needed = testPosts(input.accounts.length);
  const tested = new Map(videos.map((v) => [v.id, v.tested]));
  const inTest = (v: PlanVideo) => !v.approved && tested.get(v.id)! < needed;

  // Postagens do mesmo vídeo num intervalo: 1; mais só quando há mais contas do
  // que vídeos. Com muitas contas, o fim do teste (poucos vídeos restando) acelera.
  const share = (count: number) => Math.ceil(input.accounts.length / Math.max(1, count));
  const testing = videos.filter(inTest).length;
  const testLimit = Math.max(share(videos.length), Math.min(share(testing), Math.floor(input.accounts.length / TEST_POSTS)));

  const slotOf = (at: number) => Math.floor((at - input.startsAt) / input.intervalMs);
  const slots = new Map<string, number>();
  const slotKey = (videoId: string, at: number) => `${videoId}:${slotOf(at)}`;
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

    const busy = (v: PlanVideo) => slots.get(slotKey(v.id, at)) ?? 0;
    const lastUse = (v: PlanVideo) => account.used.get(v.id) ?? -Infinity;
    const didTest = (v: PlanVideo) => account.used.has(v.id) && lastUse(v) >= (v.countFrom ?? -Infinity);
    /** O que a conta postou há mais tempo (empate: ordem da fila); o último dela só se for o único. */
    const oldest = (list: PlanVideo[]) => {
      const options = list.length > 1 ? list.filter((v) => v.id !== account.lastVideoId) : list;
      return options.reduce<PlanVideo | undefined>((best, v) => (!best || lastUse(v) < lastUse(best) ? v : best), undefined);
    };

    const test = videos.filter(inTest);
    const pool = videos.filter((v) => !inTest(v));
    const poolLimit = share(pool.length);
    const video =
      test.find((v) => !didTest(v) && busy(v) < testLimit) ??
      oldest(test.filter((v) => v.testedAccounts >= input.accounts.length && v.id !== account.lastVideoId && busy(v) < testLimit)) ??
      oldest(pool.filter((v) => busy(v) < poolLimit)) ??
      oldest(pool) ??
      test.filter((v) => !didTest(v)).sort((a, b) => busy(a) - busy(b))[0] ??
      oldest(test)!;

    if (inTest(video)) tested.set(video.id, tested.get(video.id)! + 1);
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
