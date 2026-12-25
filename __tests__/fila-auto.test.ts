import { describe, it, expect } from "vitest";
import {
  H,
  autoStaggerMs,
  compareQueue,
  isCut,
  judgeVideo,
  parseMinViews,
  planNextPosts,
  queueIntervalMs,
  testPosts,
  type PlanAccount,
  type PlanInput,
  type PlanVideo,
  type VideoUse,
} from "../lib/fila/auto";
import { rankSequence } from "../lib/media-priority";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const MIN = 60_000;

const video = (n: number, extra: Partial<PlanVideo> = {}): PlanVideo => ({
  id: `v${n}`, position: n, approved: false, avg: null, tested: 0, testedAccounts: 0, countFrom: null, ...extra,
});
const approved = (n: number, avg: number) => video(n, { approved: true, avg, tested: 20, testedAccounts: 20 });
const account = (id: string, extra: Partial<PlanAccount> = {}): PlanAccount => ({
  id, inflight: 0, lastAt: null, lastVideoId: null, used: new Map(), ...extra,
});
/** Contas ocupadas: só dão o tamanho da fila. */
const crew = (n: number) => Array.from({ length: n }, (_, i) => account(`z${i}`, { inflight: 1 }));

function plan(extra: Partial<PlanInput> = {}): PlanInput {
  return {
    accounts: [], videos: [0, 1, 2, 3].map((n) => video(n)), recent: [],
    intervalMs: 2 * H, staggerMs: 5 * MIN, now: NOW, startsAt: NOW, ...extra,
  };
}

describe("métrica obrigatória", () => {
  it("aceita só inteiro positivo", () => {
    expect(parseMinViews("500")).toBe(500);
    expect(parseMinViews(1000)).toBe(1000);
    for (const bad of ["", "  ", "abc", "0", -1, 1.5, null, undefined, NaN, 1e12]) expect(parseMinViews(bad)).toBeNull();
  });

  it("soma das views ÷ postagens: igual à métrica fica, abaixo sai", () => {
    expect(judgeVideo({ maturePosts: 20, matureViews: 10_000 }, 500, 23)).toEqual({ verdict: "keep", avg: 500 });
    expect(judgeVideo({ maturePosts: 20, matureViews: 9_999 }, 500, 23).verdict).toBe("cut");
  });

  it("só julga com as 20 postagens medidas (uma por conta em fila menor, no mínimo 5)", () => {
    const j = (maturePosts: number, contas: number) => judgeVideo({ maturePosts, matureViews: 10 * maturePosts }, 500, contas).verdict;
    expect(j(0, 23)).toBe("evaluating");
    expect(j(19, 23)).toBe("evaluating");
    expect(j(20, 23)).toBe("cut");
    expect(j(20, 100)).toBe("cut");
    expect(j(9, 10)).toBe("evaluating");
    expect(j(10, 10)).toBe("cut");
    expect([0, 1, 5, 12, 20, 100].map(testPosts)).toEqual([5, 5, 5, 12, 20, 20]);
  });

  it("descartado só volta quando a média alcança a métrica", () => {
    expect(isCut({ verdict: "evaluating", avg: null }, true)).toBe(true);
    expect(isCut({ verdict: "evaluating", avg: null }, false)).toBe(false);
    expect(isCut({ verdict: "keep", avg: 600 }, true)).toBe(false);
  });
});

describe("ordem da fila", () => {
  it("aprovados pela média, depois os em teste na sequência", () => {
    const list = [video(0), approved(5, 80), video(2), approved(9, 300)].sort(compareQueue);
    expect(list.map((v) => v.id)).toEqual(["v9", "v5", "v0", "v2"]);
  });

  it("mais visualizados: a média nas próprias contas vem antes das views da origem", () => {
    const c = (id: string, views: number) => ({ id, views, public_url: "", caption: null });
    const list = [c("a", 9_000), c("b", 0), c("c", 100), c("d", 0)];
    const own = new Map([["b", 40], ["d", 900]]);
    expect(rankSequence(list, "views", new Map(), "x", own).map((v) => v.id)).toEqual(["d", "b", "a", "c"]);
    expect(rankSequence(list, "views", new Map(), "x").slice(0, 2).map((v) => v.id)).toEqual(["a", "c"]);
  });
});

describe("próximo post de cada conta", () => {
  it("no mesmo horário cada conta posta um vídeo diferente, espaçadas", () => {
    const r = planNextPosts(plan({ accounts: [account("a"), account("b"), account("c")] }));
    expect(r.map((p) => p.videoId)).toEqual(["v0", "v1", "v2"]);
    expect(r.map((p) => p.at - NOW)).toEqual([0, 5 * MIN, 10 * MIN]);
  });

  it("respeita o início configurado", () => {
    expect(planNextPosts(plan({ accounts: [account("a")], startsAt: NOW + 5 * H }))[0].at).toBe(NOW + 5 * H);
  });

  it("mantém o intervalo exato; conta atrasada entra a partir de agora", () => {
    const at = NOW - MIN;
    const own = account("a", { lastAt: at, lastVideoId: "v0", used: new Map([["v0", at]]) });
    expect(planNextPosts(plan({ accounts: [own] }))).toEqual([{ accountId: "a", videoId: "v1", at: at + 2 * H }]);
    expect(planNextPosts(plan({ accounts: [{ ...own, lastAt: NOW - 9 * H }] }))[0].at).toBe(NOW);
  });

  it("no teste a conta não repete vídeo; religado à mão recomeça", () => {
    const used = new Map([["v0", NOW - 5 * H], ["v1", NOW - 3 * H]]);
    const acc = account("a", { lastAt: NOW - 3 * H, lastVideoId: "v1", used });
    const accounts = [acc, ...crew(22)];
    expect(planNextPosts(plan({ accounts }))[0].videoId).toBe("v2");
    const videos = [video(0, { countFrom: NOW - H }), video(1), video(2)];
    expect(planNextPosts(plan({ accounts, videos }))[0].videoId).toBe("v0");
  });

  it("teste completo não ganha mais postagem do teste; falta uma, ganha uma", () => {
    const accounts = [account("a"), account("b"), ...crew(21)];
    const videos = [video(0, { tested: 20, testedAccounts: 20 }), video(1, { tested: 19, testedAccounts: 19 }), video(2)];
    expect(planNextPosts(plan({ accounts, videos })).map((p) => p.videoId)).toEqual(["v1", "v2"]);
  });

  it("aprovados: a conta posta o que usou há mais tempo; empate, o de maior média", () => {
    const videos = [approved(0, 90), approved(1, 500), approved(2, 200)];
    const go = (used: [string, number][], lastVideoId: string | null) =>
      planNextPosts(plan({ videos, accounts: [account("a", { used: new Map(used), lastVideoId, lastAt: NOW - H })] }))[0].videoId;
    expect(go([], null)).toBe("v1");
    expect(go([["v1", NOW - H]], "v1")).toBe("v2");
    expect(go([["v1", NOW - 5 * H], ["v2", NOW - 3 * H], ["v0", NOW - H]], "v0")).toBe("v1");
  });

  it("um aprovado só: repete no intervalo; nenhum vídeo: não agenda", () => {
    const acc = account("a", { lastAt: NOW, lastVideoId: "v0", used: new Map([["v0", NOW]]) });
    expect(planNextPosts(plan({ accounts: [acc], videos: [approved(0, 90)] }))[0]).toEqual({ accountId: "a", videoId: "v0", at: NOW + 2 * H });
    expect(planNextPosts(plan({ accounts: [acc], videos: [] }))).toEqual([]);
  });

  it("conta com post em voo não ganha outro", () => {
    expect(planNextPosts(plan({ accounts: [account("a", { inflight: 1 })] }))).toEqual([]);
  });

  it("vídeo novo numa fila de aprovados: uma postagem por horário, o resto segue nos aprovados", () => {
    const videos = [...Array.from({ length: 23 }, (_, n) => approved(n, 100 + n)), video(30)];
    const r = planNextPosts(plan({ videos, accounts: Array.from({ length: 23 }, (_, i) => account(`c${i}`)), staggerMs: MIN }));
    expect(r.filter((p) => p.videoId === "v30")).toHaveLength(1);
    expect(new Set(r.map((p) => p.videoId)).size).toBe(23);
  });
});

/** Fila em memória: publica na hora, mede 8 h depois e julga pela mesma regra do motor. */
function simulate(accountCount: number, videoCount: number, perDay: number, hours: number, isGood: (n: number) => boolean) {
  const intervalMs = queueIntervalMs(perDay);
  const accs = Array.from({ length: accountCount }, (_, i) => ({ id: `c${i}`, used: new Map<string, number>(), last: null as VideoUse | null }));
  const posts: VideoUse[] = [];
  const byVideo = new Map<string, VideoUse[]>(Array.from({ length: videoCount }, (_, n) => [`v${n}`, []]));
  const cutAt = new Map<string, number>();
  let recent: VideoUse[] = [];
  for (let t = NOW; t < NOW + hours * H; t += 2 * MIN) {
    if (!accs.some((a) => !a.last || a.last.at <= t)) continue;
    const videos: PlanVideo[] = [];
    for (let n = 0; n < videoCount; n++) {
      const list = byVideo.get(`v${n}`)!;
      const measured = Math.min(20, list.filter((p) => p.at <= t - 8 * H).length);
      const j = judgeVideo({ maturePosts: measured, matureViews: measured * (isGood(n) ? 800 : 200) }, 500, accountCount);
      if (j.verdict === "cut") { if (!cutAt.has(`v${n}`)) cutAt.set(`v${n}`, t); continue; }
      videos.push(video(n, { approved: j.verdict === "keep", avg: j.avg, tested: list.length, testedAccounts: new Set(list.map((p) => p.accountId)).size }));
    }
    recent = recent.filter((p) => p.at >= t - intervalMs);
    const planned = planNextPosts({
      accounts: accs.map((a) => ({ id: a.id, inflight: a.last && a.last.at > t ? 1 : 0, lastAt: a.last?.at ?? null, lastVideoId: a.last?.videoId ?? null, used: a.used })),
      videos, recent, intervalMs, staggerMs: autoStaggerMs(accountCount, intervalMs), now: t, startsAt: NOW,
    });
    for (const p of planned) {
      const a = accs.find((x) => x.id === p.accountId)!;
      if (a.last) expect(p.at - a.last.at).toBe(intervalMs); // nunca para, nunca adianta
      a.last = p;
      a.used.set(p.videoId, p.at);
      posts.push(p);
      recent.push(p);
      byVideo.get(p.videoId)!.push(p);
    }
  }
  /** Horas até a 20ª postagem do vídeo. */
  const doneAt = (n: number) => (byVideo.get(`v${n}`)!.map((p) => p.at).sort((a, b) => a - b)[testPosts(accountCount) - 1] - NOW) / H;
  return { posts, byVideo, cutAt, doneAt };
}

describe("simulação da fila", () => {
  it("23 contas, 135 vídeos, de 30 em 30 min", () => {
    const good = (n: number) => n % 4 === 0; // 34 bons
    const { posts, byVideo, cutAt, doneAt } = simulate(23, 135, 48, 96, good);
    // Vídeo 1: 20 postagens em 20 contas, em umas 9h30.
    expect(doneAt(0)).toBeGreaterThan(9);
    expect(doneAt(0)).toBeLessThan(10.5);
    for (const list of byVideo.values()) {
      const first = list.slice().sort((a, b) => a.at - b.at).slice(0, 20);
      expect(new Set(first.map((p) => p.accountId)).size).toBe(20);
    }
    expect(Math.max(...Array.from({ length: 135 }, (_, n) => doneAt(n)))).toBeLessThan(2.7 * 24);
    // Só os ruins saem, e todos saem.
    expect(cutAt.size).toBe(101);
    expect([...cutAt.keys()].every((id) => !good(Number(id.slice(1))))).toBe(true);
    // Fila limpa: cada conta alterna os 34 aprovados antes de repetir.
    const late = posts.filter((p) => p.at > NOW + 78 * H);
    expect(late.every((p) => good(Number(p.videoId.slice(1))))).toBe(true);
    for (let i = 0; i < 23; i++) {
      const own = late.filter((p) => p.accountId === `c${i}`).map((p) => p.videoId);
      expect(new Set(own.slice(0, 30)).size).toBe(30);
    }
  });

  it("100 contas: os 135 testados em menos de um dia", () => {
    const { byVideo, cutAt, doneAt } = simulate(100, 135, 48, 34, (n) => n % 4 === 0);
    for (const list of byVideo.values()) {
      expect(new Set(list.slice().sort((a, b) => a.at - b.at).slice(0, 20).map((p) => p.accountId)).size).toBe(20);
    }
    expect(Math.max(...Array.from({ length: 135 }, (_, n) => doneAt(n)))).toBeLessThan(20);
    expect(cutAt.size).toBe(101);
  });

  it("2 contas e 4 vídeos: repete nas contas até as 5 postagens do teste", () => {
    const { byVideo, cutAt } = simulate(2, 4, 24, 40, (n) => n < 2);
    for (const list of byVideo.values()) expect(list.length).toBeGreaterThanOrEqual(5);
    expect([...cutAt.keys()].sort()).toEqual(["v2", "v3"]);
  });
});
