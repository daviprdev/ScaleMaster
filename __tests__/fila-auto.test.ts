import { describe, it, expect } from "vitest";
import {
  H,
  autoStaggerMs,
  isCut,
  judgeVideo,
  parseMinViews,
  planNextPosts,
  queueIntervalMs,
  type PlanInput,
  type VideoUse,
} from "../lib/fila/auto";

const NOW = Date.parse("2026-12-26T12:00:00Z");

function plan(extra: Partial<PlanInput> = {}): PlanInput {
  return {
    accounts: [],
    sequence: ["v0", "v1", "v2", "v3"].map((id, position) => ({ id, position })),
    activeIds: new Set(["v0", "v1", "v2", "v3"]),
    recent: [],
    intervalMs: 2 * H,
    staggerMs: 5 * 60_000,
    now: NOW,
    startsAt: NOW,
    enrolledCount: 0,
    ...extra,
  };
}
const fresh = (id: string) => ({ id, inflight: 0, lastAt: null, lastVideoId: null });

describe("métrica obrigatória", () => {
  it("aceita só inteiro positivo", () => {
    expect(parseMinViews("500")).toBe(500);
    expect(parseMinViews(1000)).toBe(1000);
    for (const bad of ["", "  ", "abc", "0", -1, 1.5, null, undefined, NaN, 1e12]) expect(parseMinViews(bad)).toBeNull();
  });

  it("igual à métrica fica; abaixo sai", () => {
    expect(judgeVideo({ maturePosts: 4, matureViews: 2000 }, 500)).toEqual({ verdict: "keep", avg: 500 });
    expect(judgeVideo({ maturePosts: 4, matureViews: 1999 }, 500).verdict).toBe("cut");
  });

  it("a primeira leitura válida já decide; sem nenhuma, não", () => {
    expect(judgeVideo({ maturePosts: 1, matureViews: 10 }, 500)).toEqual({ verdict: "cut", avg: 10 });
    expect(judgeVideo({ maturePosts: 0, matureViews: 0 }, 500)).toEqual({ verdict: "evaluating", avg: null });
  });

  it("descartado só volta quando a média alcança a métrica", () => {
    expect(isCut({ verdict: "evaluating", avg: null }, true)).toBe(true);
    expect(isCut({ verdict: "evaluating", avg: null }, false)).toBe(false);
    expect(isCut({ verdict: "keep", avg: 600 }, true)).toBe(false);
  });
});

describe("próximo post de cada conta", () => {
  it("contas novas começam em vídeos diferentes, espaçadas", () => {
    const r = planNextPosts(plan({ accounts: [fresh("a"), fresh("b"), fresh("c")] }));
    expect(r.map((p) => p.videoId)).toEqual(["v0", "v1", "v2"]);
    expect(r.map((p) => p.at - NOW)).toEqual([0, 5 * 60_000, 10 * 60_000]);
  });

  it("respeita o início configurado", () => {
    expect(planNextPosts(plan({ accounts: [fresh("a")], startsAt: NOW + 5 * H }))[0].at).toBe(NOW + 5 * H);
  });

  it("segue a sequência no intervalo exato e recomeça no fim", () => {
    const at = NOW - 60_000;
    const acc = (lastVideoId: string) => ({ id: "a", inflight: 0, lastAt: at, lastVideoId });
    expect(planNextPosts(plan({ accounts: [acc("v1")] }))).toEqual([{ accountId: "a", videoId: "v2", at: at + 2 * H }]);
    expect(planNextPosts(plan({ accounts: [acc("v3")] }))[0].videoId).toBe("v0");
  });

  it("pula o descartado e continua do lugar mesmo se o último saiu da fila", () => {
    const r = planNextPosts(
      plan({ accounts: [{ id: "a", inflight: 0, lastAt: NOW, lastVideoId: "v1" }], activeIds: new Set(["v0", "v3"]) }),
    );
    expect(r[0].videoId).toBe("v3");
  });

  it("conta com post em voo não ganha outro", () => {
    expect(planNextPosts(plan({ accounts: [{ ...fresh("a"), inflight: 1 }] }))).toEqual([]);
  });

  it("sem vídeo ativo não agenda nada", () => {
    expect(planNextPosts(plan({ accounts: [fresh("a")], activeIds: new Set() }))).toEqual([]);
  });

  it("não repete o vídeo na conta em menos de 24h", () => {
    const uses: VideoUse[] = [{ accountId: "a", videoId: "v0", at: NOW - 2 * H }];
    const only = plan({
      accounts: [{ id: "a", inflight: 0, lastAt: NOW - 2 * H, lastVideoId: "v0" }],
      activeIds: new Set(["v0"]),
      recent: uses,
    });
    expect(planNextPosts(only)).toEqual([]);
    const later = planNextPosts({ ...only, now: NOW + 21 * H });
    expect(later).toEqual([{ accountId: "a", videoId: "v0", at: NOW + 22 * H }]);
  });

  it("simulação de 3 dias: 5 contas, 12 posts por dia, com corte no 2º dia", () => {
    const intervalMs = queueIntervalMs(12);
    const sequence = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, position: i }));
    let active = new Set(sequence.map((v) => v.id));
    const posts: VideoUse[] = [];
    let ids = ["a", "b", "c", "d"];
    for (let t = NOW; t < NOW + 72 * H; t += 2 * 60_000) {
      if (t === NOW + 24 * H) active = new Set(sequence.filter((v) => v.position % 2 === 0).map((v) => v.id));
      if (t === NOW + 30 * H) ids = [...ids, "nova"];
      const planned = planNextPosts({
        accounts: ids.map((id) => {
          const own = posts.filter((p) => p.accountId === id);
          const last = own[own.length - 1];
          return { id, inflight: last && last.at > t ? 1 : 0, lastAt: last?.at ?? null, lastVideoId: last?.videoId ?? null };
        }),
        sequence,
        activeIds: active,
        recent: posts.filter((p) => p.at >= t - 24 * H),
        intervalMs,
        staggerMs: autoStaggerMs(ids.length, intervalMs),
        now: t,
        startsAt: NOW,
        enrolledCount: ids.length === 5 ? 4 : 0,
      });
      posts.push(...planned);
    }
    for (const id of ids) {
      const own = posts.filter((p) => p.accountId === id);
      for (let i = 1; i < own.length; i++) expect(own[i].at - own[i - 1].at).toBe(intervalMs);
      for (const p of own) {
        const repeats = own.filter((o) => o.videoId === p.videoId && o.at > p.at && o.at - p.at < 24 * H);
        expect(repeats).toEqual([]);
      }
      expect(own.length).toBeGreaterThanOrEqual(id === "nova" ? 21 : 36);
    }
    const afterCut = posts.filter((p) => p.at > NOW + 26 * H);
    expect(afterCut.every((p) => active.has(p.videoId))).toBe(true);
    expect(posts.find((p) => p.accountId === "nova")!.at).toBe(NOW + 30 * H);
  });
});
