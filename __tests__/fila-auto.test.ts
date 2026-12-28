import { describe, it, expect } from "vitest";
import {
  H,
  autoStaggerMs,
  planNextPosts,
  queueIntervalMs,
  type PlanAccount,
  type PlanInput,
  type PlanVideo,
  type VideoUse,
} from "../lib/fila/auto";
import { rankSequence } from "../lib/media-priority";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const MIN = 60_000;

const video = (n: number): PlanVideo => ({ id: `v${n}`, position: n });
const videosUpTo = (n: number) => Array.from({ length: n }, (_, i) => video(i));
const account = (id: string, extra: Partial<PlanAccount> = {}): PlanAccount => ({
  id, inflight: 0, lastAt: null, lastVideoId: null, used: new Map(), ...extra,
});

function plan(extra: Partial<PlanInput> = {}): PlanInput {
  return {
    accounts: [], videos: videosUpTo(4), recent: [],
    intervalMs: 2 * H, staggerMs: 5 * MIN, now: NOW, startsAt: NOW, ...extra,
  };
}

describe("ordem da fila", () => {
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

  it("vídeo que outra conta posta nesse horário fica para depois", () => {
    const recent = [{ accountId: "z", videoId: "v0", at: NOW + MIN }];
    expect(planNextPosts(plan({ accounts: [account("a")], recent }))[0].videoId).toBe("v1");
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

  it("a conta posta o que usou há mais tempo; nunca postado vem antes, na sequência", () => {
    const go = (used: [string, number][], lastVideoId: string | null) =>
      planNextPosts(plan({ videos: videosUpTo(3), accounts: [account("a", { used: new Map(used), lastVideoId, lastAt: NOW - H })] }))[0].videoId;
    expect(go([], null)).toBe("v0");
    expect(go([["v0", NOW - H]], "v0")).toBe("v1");
    expect(go([["v1", NOW - 5 * H], ["v2", NOW - 3 * H], ["v0", NOW - H]], "v0")).toBe("v1");
  });

  it("um vídeo só: repete no intervalo; nenhum vídeo: não agenda", () => {
    const acc = account("a", { lastAt: NOW, lastVideoId: "v0", used: new Map([["v0", NOW]]) });
    expect(planNextPosts(plan({ accounts: [acc], videos: [video(0)] }))[0]).toEqual({ accountId: "a", videoId: "v0", at: NOW + 2 * H });
    expect(planNextPosts(plan({ accounts: [acc], videos: [] }))).toEqual([]);
  });

  it("dois vídeos: não repete o último mesmo com o outro ocupado", () => {
    const acc = account("a", { lastAt: NOW, lastVideoId: "v0", used: new Map([["v0", NOW], ["v1", NOW - H]]) });
    const recent = [{ accountId: "z", videoId: "v1", at: NOW + 2 * H }];
    expect(planNextPosts(plan({ accounts: [acc], videos: videosUpTo(2), recent }))[0].videoId).toBe("v1");
  });

  it("conta com post em voo não ganha outro", () => {
    expect(planNextPosts(plan({ accounts: [account("a", { inflight: 1 })] }))).toEqual([]);
  });

  it("mais contas do que vídeos: divide por igual", () => {
    const r = planNextPosts(plan({ accounts: Array.from({ length: 10 }, (_, i) => account(`c${i}`)), staggerMs: MIN }));
    const count = videosUpTo(4).map((v) => r.filter((p) => p.videoId === v.id).length);
    expect(count.reduce((a, b) => a + b)).toBe(10);
    expect(Math.max(...count)).toBeLessThanOrEqual(3);
  });
});

/** Fila em memória. `active(n, t)`: o vídeo n está ligado no instante t. */
function simulate(accountIds: (t: number) => string[], videoCount: number, perDay: number, hours: number, active: (n: number, t: number) => boolean) {
  const intervalMs = queueIntervalMs(perDay);
  const state = new Map<string, { used: Map<string, number>; last: VideoUse | null }>();
  const posts: VideoUse[] = [];
  for (let t = NOW; t < NOW + hours * H; t += 2 * MIN) {
    const ids = accountIds(t);
    for (const id of ids) if (!state.has(id)) state.set(id, { used: new Map(), last: null });
    const planned = planNextPosts({
      accounts: ids.map((id) => {
        const a = state.get(id)!;
        return { id, inflight: a.last && a.last.at > t ? 1 : 0, lastAt: a.last?.at ?? null, lastVideoId: a.last?.videoId ?? null, used: a.used };
      }),
      videos: videosUpTo(videoCount).filter((v) => active(v.position, t)),
      recent: posts.slice(-3 * ids.length).filter((p) => p.at >= t - intervalMs),
      intervalMs, staggerMs: autoStaggerMs(ids.length, intervalMs), now: t, startsAt: NOW,
    });
    for (const p of planned) {
      const a = state.get(p.accountId)!;
      if (a.last) expect(p.at - a.last.at).toBe(intervalMs); // nunca para, nunca adianta
      a.last = p;
      a.used.set(p.videoId, p.at);
      posts.push(p);
    }
  }
  return posts;
}

describe("simulação da fila", () => {
  const crew = Array.from({ length: 27 }, (_, i) => `c${i}`);

  it("27 contas e 135 vídeos: nada sai sozinho, e cada conta passa por todos antes de repetir", () => {
    const posts = simulate(() => crew, 135, 48, 7 * 24, () => true);
    expect(posts.length).toBeGreaterThanOrEqual(27 * 48 * 7);
    for (const id of crew) {
      const own = posts.filter((p) => p.accountId === id).map((p) => p.videoId);
      expect(new Set(own.slice(0, 135)).size).toBeGreaterThan(125);
      expect(new Set(own).size).toBe(135);
      expect(own.every((v, i) => v !== own[i - 1])).toBe(true);
    }
    const slots = new Map<number, string[]>();
    for (const p of posts) {
      const k = Math.floor((p.at - NOW) / (30 * MIN));
      slots.set(k, [...(slots.get(k) ?? []), p.videoId]);
    }
    for (const list of slots.values()) expect(new Set(list).size).toBe(list.length);
  });

  it("desligado para na hora e o resto segue; religado volta; conta nova entra", () => {
    const off = NOW + 24 * H;
    const on = NOW + 48 * H;
    const posts = simulate((t) => (t < off ? crew : [...crew, "nova"]), 40, 48, 72, (n, t) => n >= 10 || t < off || t >= on);
    const slack = 30 * MIN; // post agendado antes de desligar (o motor real troca na hora)
    const ruins = (from: number, to: number) => posts.filter((p) => p.at >= from && p.at < to && Number(p.videoId.slice(1)) < 10).length;
    expect(ruins(NOW, off)).toBeGreaterThan(0);
    expect(ruins(off + slack, on)).toBe(0);
    expect(ruins(on, on + 24 * H)).toBeGreaterThan(0);
    const nova = posts.filter((p) => p.accountId === "nova");
    expect(nova[0].at - off).toBeLessThan(30 * MIN);
    expect(nova.length).toBeGreaterThanOrEqual(95);
  });
});
