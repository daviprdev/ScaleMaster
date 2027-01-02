import { beforeEach, describe, expect, it, vi } from "vitest";

const runAutoCampaign = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../lib/fila/auto-run", () => ({ runAutoCampaign }));

import { deleteQueueVideo } from "../lib/fila/delete-video";

type Row = Record<string, unknown>;

/** Banco em memória com o que a exclusão usa; excluir o vídeo zera o video_id dos posts, como a FK. */
function fakeAdmin(tables: { videos_library: Row[]; scheduled_posts: Row[] }, onVideoDelete?: () => void) {
  const files: string[] = [];
  const from = (table: keyof typeof tables) => {
    const tests: ((r: Row) => boolean)[] = [];
    let del = false;
    let head = false;
    const run = () => {
      const hit = tables[table].filter((r) => tests.every((t) => t(r)));
      if (del) {
        tables[table] = tables[table].filter((r) => !hit.includes(r));
        if (table === "videos_library") {
          onVideoDelete?.();
          for (const p of tables.scheduled_posts) if (hit.some((v) => v.id === p.video_id)) p.video_id = null;
        }
      }
      return { data: head ? null : hit.map((r) => ({ ...r })), count: hit.length, error: null };
    };
    const q = {
      select: (_c?: string, o?: { head?: boolean }) => ((head = !!o?.head), q),
      delete: () => ((del = true), q),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (tests.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return q;
  };
  const storage = { from: () => ({ remove: async (p: string[]) => (files.push(...p), { error: null }) }) };
  return { admin: { from, storage } as never, tables, files };
}

const video = (id: string, extra: Row = {}) => ({ id, user_id: "u", public_url: `url/${id}`, storage_path: `videos/${id}.mp4`, ...extra });
const post = (id: string, video_id: string, extra: Row = {}) => ({
  id, user_id: "u", video_id, video_url: `url/${video_id}`, status: "pending", creation_id: null, campaign_id: "c1", ...extra,
});

describe("deleteQueueVideo", () => {
  beforeEach(() => runAutoCampaign.mockClear());

  it("apaga vídeo, arquivo e agendados dele; publicados e outros vídeos ficam", async () => {
    const db = fakeAdmin({
      videos_library: [video("a"), video("b")],
      scheduled_posts: [post("p1", "a"), post("p2", "a", { status: "published", creation_id: "x" }), post("p3", "b")],
    });
    expect(await deleteQueueVideo(db.admin, "u", "a")).toBe("deleted");
    expect(db.tables.videos_library.map((v) => v.id)).toEqual(["b"]);
    expect(db.tables.scheduled_posts.map((p) => p.id)).toEqual(["p2", "p3"]);
    expect(db.files).toEqual(["videos/a.mp4"]);
    expect(runAutoCampaign.mock.calls.map((c) => (c as unknown[])[1])).toEqual(["c1"]);
  });

  it("vídeo sendo publicado: não apaga nada", async () => {
    for (const extra of [{ status: "publishing" }, { creation_id: "container" }]) {
      const db = fakeAdmin({ videos_library: [video("a")], scheduled_posts: [post("p1", "a", extra)] });
      expect(await deleteQueueVideo(db.admin, "u", "a")).toBe("publishing");
      expect(db.tables.videos_library).toHaveLength(1);
      expect(db.tables.scheduled_posts).toHaveLength(1);
      expect(db.files).toEqual([]);
    }
  });

  it("vídeo de outro usuário não é encontrado nem tocado", async () => {
    const db = fakeAdmin({ videos_library: [video("a", { user_id: "outro" })], scheduled_posts: [] });
    expect(await deleteQueueVideo(db.admin, "u", "a")).toBe("not_found");
    expect(db.tables.videos_library).toHaveLength(1);
    expect(db.files).toEqual([]);
  });

  it("post agendado no meio da exclusão também sai", async () => {
    const tables = { videos_library: [video("a")], scheduled_posts: [] as Row[] };
    const db = fakeAdmin(tables, () => tables.scheduled_posts.push(post("novo", "a")));
    expect(await deleteQueueVideo(db.admin, "u", "a")).toBe("deleted");
    expect(db.tables.scheduled_posts).toEqual([]);
  });

  it("arquivo usado por outro registro fica no Storage", async () => {
    const db = fakeAdmin({ videos_library: [video("a"), video("b", { storage_path: "videos/a.mp4" })], scheduled_posts: [] });
    expect(await deleteQueueVideo(db.admin, "u", "a")).toBe("deleted");
    expect(db.files).toEqual([]);
  });
});
