import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceSearch, chosenSourceState, configuredSources, mergeReels } from "@/lib/inspiration-scrape";
import { fetchFreshVideoUrl } from "@/lib/reel-video-url";

type Row = Record<string, any>;

/** Supabase de mentira com as duas tabelas que a busca usa. */
function fakeAdmin(search: Row, profile: Row | null = null) {
  const db = { search, profile };
  const admin = {
    from(table: string) {
      let patch: Row | null = null;
      const rows = () => {
        if (table === "scraped_profiles") return db.profile ? [db.profile] : [];
        if (patch) Object.assign(db.search, patch);
        return [{ ...db.search }];
      };
      const q: any = {
        update: (p: Row) => ((patch = p), q),
        select: () => q,
        eq: () => q,
        or: () => q,
        maybeSingle: async () => ({ data: rows()[0] ?? null }),
        upsert: async (p: Row) => ((db.profile = p), { error: null }),
        then: (ok: any, no: any) => Promise.resolve({ data: rows(), error: null }).then(ok, no),
      };
      return q;
    },
  };
  return { admin: admin as any, db };
}

const newSearch = (extra: Row = {}): Row => ({
  id: "s1", user_id: "u1", username: "perfil", status: "running", limit_items: 0,
  run_ids: ["", "0", "0"], fallback_run_ids: [], created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(), error_message: null, reel_count: null, ...extra,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const hikerReel = (code: string) => ({ pk: code, code, video_url: `https://cdn/hiker/${code}`, caption_text: `leg ${code}`, play_count: 10 });
const apifyItem = (code: string, views = 500) => ({
  id: code, shortCode: code, videoUrl: `https://cdn/apify/${code}`, caption: `apify ${code}`,
  videoPlayCount: views, likesCount: 3, commentsCount: 1, videoDuration: 9.5, ownerUsername: "perfil", ownerFullName: "Perfil X",
});
const scItem = (code: string) => ({ media: { pk: code, id: code, code, url: "", taken_at: 0, created_at: "", caption: null, play_count: 7, video_versions: [{ url: `https://cdn/sc/${code}`, width: 1, height: 1 }] } });

let calls: { method: string; url: string; body: any }[] = [];
let routes: [RegExp, (url: string) => Response][] = [];

beforeEach(() => {
  calls = [];
  routes = [];
  vi.stubEnv("HIKERAPI_KEYS", "");
  vi.stubEnv("HIKERAPI_KEY", "h1");
  vi.stubEnv("APIFY_API_TOKENS", "");
  vi.stubEnv("APIFY_API_TOKEN", "a1");
  vi.stubEnv("SCRAPECREATORS_API_KEY", "sc1");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: any, init?: any) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(init.body) : null });
    const route = routes.find(([re]) => re.test(url));
    if (!route) throw new Error(`chamada inesperada: ${url}`);
    return route[1](url);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const hikerEmpty = () => routes.push([/hikerapi/, () => json({ detail: "sem saldo" }, 402)]);
const apifyCredit = (max: number, used: number) =>
  routes.push([/users\/me\/limits/, () => json({ data: { limits: { maxMonthlyUsageUsd: max }, current: { monthlyUsageUsd: used } } })]);
const apifyStart = () => routes.push([/acts\/apify~instagram-reel-scraper\/runs/, () => json({ data: { id: "run1", status: "READY" } }, 201)]);
const apifyRun = (status: string, maxTotalChargeUsd = 5) =>
  routes.push([/actor-runs\/run1/, () => json({ data: { id: "run1", status, defaultDatasetId: "ds1", options: { maxTotalChargeUsd } } })]);
const apifyItems = (items: any[]) =>
  routes.push([/datasets\/ds1/, (url) => {
    const q = new URL(url).searchParams;
    const from = Number(q.get("offset"));
    return json(items.slice(from, from + Number(q.get("limit"))));
  }]);

async function runToEnd(admin: any, max = 12) {
  for (let i = 0; i < max; i++) {
    const r = await advanceSearch(admin, "s1");
    if (r.status !== "running") return r;
  }
  throw new Error("a busca não terminou");
}

describe("fontes das Inspirações", () => {
  it("usa só as configuradas, na ordem HikerAPI, Apify, ScrapeCreators", () => {
    expect(configuredSources()).toEqual(["hiker", "apify", "scrapecreators"]);
    vi.stubEnv("HIKERAPI_KEY", "");
    expect(configuredSources()).toEqual(["apify", "scrapecreators"]);
  });

  it("com saldo, a HikerAPI termina sozinha e nada é gasto nas outras", async () => {
    routes.push([/user\/by\/username/, () => json({ pk: "9", username: "perfil" })]);
    routes.push([/clips\/chunk/, () => json([[hikerReel("A")], null])]);
    const { admin } = fakeAdmin(newSearch());
    const r = await runToEnd(admin);
    expect(r.status === "done" && r.reels.map((x) => x.shortCode)).toEqual(["A"]);
    expect(calls.every((c) => c.url.includes("hikerapi"))).toBe(true);
  });

  it("sem saldo na HikerAPI, busca o perfil inteiro pela Apify, com legenda e views", async () => {
    hikerEmpty(); apifyCredit(5, 1.237); apifyStart(); apifyRun("SUCCEEDED");
    apifyItems(Array.from({ length: 1203 }, (_, i) => apifyItem(`R${i}`)));
    const { admin, db } = fakeAdmin(newSearch(), { videos_data: [{ shortCode: "VELHO" }], profile_pic_url: "foto" });
    const r = await runToEnd(admin);
    expect(r.status === "done" && r.reels.length).toBe(1203);
    expect(r.status === "done" && r.reels[0]).toMatchObject({ originalCaption: "apify R0", views: 500, likes: 3, videoUrl: "https://cdn/apify/R0" });
    expect(db.profile).toMatchObject({ full_name: "Perfil X", profile_pic_url: "foto", video_count: 1203 });
    expect(db.search).toMatchObject({ status: "done", reel_count: 1203 });

    const starts = calls.filter((c) => c.method === "POST");
    expect(starts).toHaveLength(1);
    expect(new URL(starts[0].url).searchParams.get("maxTotalChargeUsd")).toBe("3.76");
    expect(starts[0].body).toMatchObject({ username: ["perfil"], resultsLimit: 5000 });
  });

  it("enquanto o run da Apify roda, não inicia outro (não paga duas vezes)", async () => {
    hikerEmpty(); apifyCredit(5, 0); apifyStart(); apifyRun("RUNNING");
    const { admin } = fakeAdmin(newSearch());
    for (let i = 0; i < 6; i++) expect((await advanceSearch(admin, "s1")).status).toBe("running");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("saldo que acaba no meio: mantém o que veio e completa pela Apify", async () => {
    hikerEmpty(); apifyCredit(5, 0); apifyStart(); apifyRun("SUCCEEDED"); apifyItems([apifyItem("A"), apifyItem("B")]);
    const { admin } = fakeAdmin(
      newSearch({ run_ids: ["cur", "3", "2", "9"] }),
      { videos_data: [
        { id: "A", shortCode: "A", videoUrl: "velho", views: 1, caption: "", originalCaption: "" },
        { id: "Z", shortCode: "Z", videoUrl: "z", views: 1, caption: "", originalCaption: "" },
      ] }
    );
    const r = await runToEnd(admin);
    expect(r.status === "done" && r.reels.map((x) => [x.shortCode, x.videoUrl])).toEqual([
      ["A", "https://cdn/apify/A"], ["Z", "z"], ["B", "https://cdn/apify/B"],
    ]);
  });

  it("Apify sem crédito: não inicia run e vai para a ScrapeCreators sem links velhos", async () => {
    hikerEmpty(); apifyCredit(5, 4.99);
    routes.push([/user\/reels/, () => json({ success: true, items: [scItem("A")], paging_info: { max_id: null, more_available: false } })]);
    routes.push([/instagram\/post/, () => json({ data: { xdt_shortcode_media: { edge_media_to_caption: { edges: [{ node: { text: "legenda" } }] } } } })]);
    const { admin } = fakeAdmin(newSearch(), { videos_data: [{ id: "A", shortCode: "A", videoUrl: "vencido", views: 1, originalCaption: "" }, { id: "V", shortCode: "V", videoUrl: "vencido", views: 1 }] });
    const r = await runToEnd(admin);
    expect(r.status === "done" && r.reels).toHaveLength(1);
    expect(r.status === "done" && r.reels[0]).toMatchObject({ videoUrl: "https://cdn/sc/A", originalCaption: "legenda" });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("crédito da Apify que acaba no meio não passa por lista completa", async () => {
    vi.stubEnv("SCRAPECREATORS_API_KEY", "");
    hikerEmpty(); apifyCredit(5, 4.74); apifyStart(); apifyRun("SUCCEEDED", 0.26);
    apifyItems(Array.from({ length: 100 }, (_, i) => apifyItem(`R${i}`)));
    const { admin, db } = fakeAdmin(newSearch());
    const r = await runToEnd(admin);
    expect(r.status === "error" && r.error).toMatch(/Apify: crédito do mês acabou no meio.*100 reels ficaram salvos/);
    expect(db.profile?.video_count).toBe(100);
  });

  it("tudo sem saldo: erro diz o motivo de cada fonte", async () => {
    hikerEmpty(); apifyCredit(5, 5);
    routes.push([/scrapecreators/, () => json({}, 402)]);
    const { admin, db } = fakeAdmin(newSearch());
    const r = await runToEnd(admin);
    expect(r.status === "error" && r.error).toBe(
      "Nenhuma fonte conseguiu terminar a busca (HikerAPI: sem saldo; Apify: sem crédito neste mês; ScrapeCreators: sem créditos)."
    );
    expect(db.search.status).toBe("error");
  });

  it("falha temporária da Apify tenta de novo em vez de trocar de fonte", async () => {
    hikerEmpty();
    routes.push([/users\/me\/limits/, () => json({ error: { type: "x" } }, 503)]);
    const { admin, db } = fakeAdmin(newSearch());
    for (let i = 0; i < 3; i++) expect((await advanceSearch(admin, "s1")).status).toBe("running");
    expect(db.search.fallback_run_ids[0]).toBe("apify");
  });

  it("fonte escolhida: usa só ela, mesmo com as outras configuradas", async () => {
    apifyCredit(5, 0); apifyStart(); apifyRun("SUCCEEDED"); apifyItems([apifyItem("A")]);
    const { admin } = fakeAdmin(newSearch({ fallback_run_ids: chosenSourceState("apify") }));
    expect((await runToEnd(admin)).status).toBe("done");
    expect(calls.every((c) => c.url.includes("api.apify.com"))).toBe(true);
  });

  it("fonte escolhida sem saldo: avisa em vez de gastar outra", async () => {
    hikerEmpty();
    const { admin } = fakeAdmin(newSearch({ fallback_run_ids: chosenSourceState("hiker") }));
    const r = await runToEnd(admin);
    expect(r.status === "error" && r.error).toBe("HikerAPI: sem saldo. Escolha outra fonte ou use o Automático.");
    expect(calls.every((c) => c.url.includes("hikerapi"))).toBe(true);
  });

  it("nenhum token aparece no que é gravado", async () => {
    vi.stubEnv("APIFY_API_TOKEN", "TOKENSECRETO");
    hikerEmpty();
    routes.push([/apify/, () => json({ error: { type: "user-or-token-not-found" } }, 401)]);
    routes.push([/scrapecreators/, () => json({}, 402)]);
    const { admin, db } = fakeAdmin(newSearch());
    await runToEnd(admin);
    expect(JSON.stringify(db)).not.toContain("TOKENSECRETO");
    expect(calls.some((c) => c.url.includes("TOKENSECRETO"))).toBe(false);
  });
});

describe("mergeReels", () => {
  const reel = (p: Row) => ({ id: "A", shortCode: "A", thumbnailUrl: null, videoUrl: "v", caption: "", originalCaption: null, sourceUrl: null, views: 0, likes: 0, comments: 0, duration: 0, owner: "x", gradient: "", ...p }) as any;
  it("link novo vence, legenda e views não se perdem", () => {
    const [r] = mergeReels([reel({ videoUrl: "velho", caption: "oi", originalCaption: "oi", views: 90 })], [reel({ videoUrl: "novo" })]);
    expect(r).toMatchObject({ videoUrl: "novo", caption: "oi", originalCaption: "oi", views: 90 });
  });
});

describe("Re-buscar do card", () => {
  it("sem saldo na HikerAPI usa a ScrapeCreators", async () => {
    hikerEmpty();
    routes.push([/instagram\/post/, () => json({ data: { xdt_shortcode_media: { video_url: "https://cdn/novo" } } })]);
    expect(await fetchFreshVideoUrl("ABC")).toBe("https://cdn/novo");
  });
});
