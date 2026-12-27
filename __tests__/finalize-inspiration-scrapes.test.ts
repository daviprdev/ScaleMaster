import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { advance, rows } = vi.hoisted(() => ({ advance: vi.fn(), rows: { current: [] as { id: string; username: string }[] } }));

vi.mock("@/lib/inspiration-scrape", () => ({ advanceSearch: advance }));
vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => {
    const q: any = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: rows.current, error: null }) };
    return { from: () => q };
  },
}));

import { GET } from "@/app/api/cron/finalize-inspiration-scrapes/route";

const run = async () =>
  (await GET(new NextRequest("http://x/api/cron/finalize-inspiration-scrapes", { headers: { authorization: "Bearer s" } }))).json();
const page = { status: "running", progressed: true };

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s");
  vi.spyOn(console, "log").mockImplementation(() => {});
  advance.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("cron finalize-inspiration-scrapes", () => {
  it("lê as páginas em sequência até o perfil terminar", async () => {
    rows.current = [{ id: "a", username: "a" }];
    for (let i = 0; i < 30; i++) advance.mockResolvedValueOnce(page);
    advance.mockResolvedValueOnce({ status: "done", reels: [] });
    expect(await run()).toEqual({ checked: 1, pages: 30, done: 1, running: 0, error: 0 });
  });

  it("não insiste quando não houve avanço (erro temporário, Apify rodando)", async () => {
    rows.current = [{ id: "a", username: "a" }];
    advance.mockResolvedValue({ status: "running" });
    expect(await run()).toMatchObject({ checked: 1, pages: 0, running: 1 });
    expect(advance).toHaveBeenCalledTimes(1);
  });

  it("reveza entre as buscas em vez de prender numa só", async () => {
    rows.current = [{ id: "a", username: "a" }, { id: "b", username: "b" }];
    advance.mockResolvedValueOnce(page).mockResolvedValueOnce(page).mockResolvedValue({ status: "done", reels: [] });
    await run();
    expect(advance.mock.calls.map((c) => c[1])).toEqual(["a", "b", "a", "b"]);
  });

  it("para no limite de tempo e deixa o resto para a próxima execução", async () => {
    vi.useFakeTimers();
    rows.current = [{ id: "a", username: "a" }];
    advance.mockImplementation(async () => { vi.setSystemTime(Date.now() + 10_000); return page; });
    expect(await run()).toMatchObject({ checked: 1, pages: 10, done: 0 });
  });
});
