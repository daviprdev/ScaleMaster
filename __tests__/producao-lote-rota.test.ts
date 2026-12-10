import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { fakeSupabase } from "./helpers/fake-supabase";

/**
 * POST /api/producao/lote (10/12, itens A e B): rota única de lote, com as
 * regras de lib/vps/criar-lote.ts e vps_devices gravado junto de cada job.
 */

const h = vi.hoisted(() => ({
  fake: null as ReturnType<typeof import("./helpers/fake-supabase").fakeSupabase> | null,
  ips: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => h.fake!.client }));
vi.mock("@/lib/encrypt", () => ({ encrypt: (s: string) => s, decrypt: (s: string) => s }));
vi.mock("@/lib/vps/testar-proxy", async (original) => ({
  ...(await original<typeof import("@/lib/vps/testar-proxy")>()),
  testarProxies: async (urls: string[]) => urls.map((_, i) => ({ estado: "viva", motivo: "ok", ip: h.ips[i] ?? null, pais: "BR", rotacao: false })),
}));

const { POST } = await import("../app/api/producao/lote/route");

const CAMPOS_DEVICE = ["android_id", "serial", "mac", "model", "manufacturer", "fingerprint", "resolucao", "timezone", "locale", "container", "volume"];

function banco() {
  return fakeSupabase({
    prod_modelos: [{ id: "m1", user_id: "u1", nome: "Modelo", ativo: true }],
    prod_apps_meta: [{ id: "a1", user_id: "u1", nome: "App", link_add: "https://scalemaster.tech/add/tokentok", perfil_destaque: "perfil1", nome_destaque: "D1", ig_app_id: "123", modo: "dev", contas_conectadas: 0, limite_testers: 25, ativo: true }],
    prod_modelo_midias: [
      { id: "f1", user_id: "u1", modelo_id: "m1", pool: "perfil", public_url: "https://s/f1.jpg", estado: "livre" },
      { id: "f2", user_id: "u1", modelo_id: "m1", pool: "story", public_url: "https://s/f2.jpg", estado: "livre" },
    ],
    emulator_agents: [{ id: "ag1", user_id: "u1", kind: "vps", instances: [], capacidade: { maxLigadas: 2, versoesIg: ["309.0.0.40.113"], ramDisponivelMb: 30000, ramTotalMb: 32000 } }],
    emulator_jobs: [],
    vps_devices: [],
    proxy_ip_uso: [],
    emulator_commands: [],
  });
}

const corpo = {
  modeloId: "m1",
  appId: "a1",
  codigos: "https://portalapi.shop/mail | SUDXHRAY\nhttps://portalapi.shop/mail | OUTROCOD",
  proxies: "1.2.3.4:8000:u1:p1\n5.6.7.8:8000:u2:p2",
  bio: "bio",
  legendaSticker: "sticker",
  legendaDestaque: "destaque",
  linkStory: "https://scalemaster.tech/add/tokentok",
};

const enviar = (body: unknown) => POST(new Request("https://scalemaster.tech/api/producao/lote", { method: "POST", body: JSON.stringify(body) }) as unknown as NextRequest);

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://exemplo.supabase.co";
  h.fake = banco();
  h.ips = ["9.9.9.1", "9.9.9.2"];
});

describe("POST /api/producao/lote", () => {
  it("lote de 2 grava 2 jobs e 2 vps_devices com todos os campos do device", async () => {
    const res = await enviar(corpo);
    const json = (await res.json()) as { enviadas: number; criados: string[] };
    expect(res.status).toBe(200);
    expect(json.enviadas).toBe(2);
    const jobs = h.fake!.tabela("emulator_jobs");
    const devices = h.fake!.tabela("vps_devices");
    expect(jobs).toHaveLength(2);
    expect(devices).toHaveLength(2);
    for (const d of devices) {
      for (const campo of CAMPOS_DEVICE) expect(d[campo], campo).toBeTruthy();
      expect(jobs.map((j) => j.id)).toContain(d.job_id);
    }
    // Device do input = device da linha (mesmo container) e índices distintos.
    const containers = devices.map((d) => d.container);
    expect(new Set(containers).size).toBe(2);
    for (const j of jobs) {
      const input = JSON.parse(String(j.input_enc)) as { device: { container: string }; app: { igAppId: string } };
      expect(containers).toContain(input.device.container);
      expect(input.app.igAppId).toBe("123");
    }
    // IP de saída de cada proxy gravado para a regra dos 7 dias.
    expect(h.fake!.tabela("proxy_ip_uso").map((r) => r.ip_saida).sort()).toEqual(["9.9.9.1", "9.9.9.2"]);
  });

  it("falha no insert do device apaga o job e ele não entra na contagem", async () => {
    h.fake!.falhar["vps_devices.insert"] = "boom";
    const res = await enviar(corpo);
    const json = (await res.json()) as { enviadas: number; criados: string[]; error: string };
    expect(res.status).toBe(500);
    expect(json.error).toBe("boom");
    expect(json.enviadas).toBe(0);
    expect(json.criados).toEqual([]);
    expect(h.fake!.tabela("emulator_jobs")).toHaveLength(0);
    expect(h.fake!.tabela("vps_devices")).toHaveLength(0);
  });

  it("dois IPs de saída iguais no batch: 409 e nada gravado", async () => {
    h.ips = ["9.9.9.9", "9.9.9.9"];
    const res = await enviar(corpo);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("mesmo IP de saída");
    expect(h.fake!.tabela("emulator_jobs")).toHaveLength(0);
  });

  it("IP de saída usado nos últimos 7 dias tira a proxy: 409 sem gravar", async () => {
    h.fake!.tabela("proxy_ip_uso").push({ ip_saida: "9.9.9.2", criado_at: new Date().toISOString() });
    const res = await enviar(corpo);
    const json = (await res.json()) as { error: string; problemas: Array<{ estado: string }> };
    expect(res.status).toBe(409);
    expect(json.problemas.map((p) => p.estado)).toContain("ip-repetido");
    expect(h.fake!.tabela("emulator_jobs")).toHaveLength(0);
  });

  it("proxy em uso por conta viva da VPS: fica fora e o lote não entra", async () => {
    h.fake!.tabela("emulator_jobs").push({ id: "velho", user_id: "u1", agent_id: "ag1", status: "done", error: null, label: "antiga", instance_index: 5, input_enc: JSON.stringify({ proxy: "http://u1:p1@1.2.3.4:8000" }) });
    const res = await enviar(corpo);
    const json = (await res.json()) as { problemas: Array<{ estado: string }> };
    expect(res.status).toBe(409);
    expect(json.problemas.map((p) => p.estado)).toContain("em-uso");
  });

  it("input.app leva appId e o modo gravado no app (dado, não suposição)", async () => {
    h.fake!.tabela("prod_apps_meta")[0].modo = "live";
    const res = await enviar(corpo);
    expect(res.status).toBe(200);
    for (const j of h.fake!.tabela("emulator_jobs")) {
      const input = JSON.parse(String(j.input_enc)) as { app: { appId: string; modo: string } };
      expect(input.app).toMatchObject({ appId: "a1", modo: "live" });
    }
  });

  it("app no limite de testers: 409 \"app no limite de testadores\" e nada gravado", async () => {
    Object.assign(h.fake!.tabela("prod_apps_meta")[0], { contas_conectadas: 25, limite_testers: 25 });
    const res = await enviar(corpo);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("app no limite de testadores");
    expect(h.fake!.tabela("emulator_jobs")).toHaveLength(0);
  });

  it("lote maior que as vagas que sobram no app: 409", async () => {
    Object.assign(h.fake!.tabela("prod_apps_meta")[0], { contas_conectadas: 24, limite_testers: 25 });
    const res = await enviar(corpo);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("1 vaga(s)");
    expect(h.fake!.tabela("emulator_jobs")).toHaveLength(0);
  });

  it("índices saem acima do que a VPS já tem (jobs e devices)", async () => {
    h.fake!.tabela("emulator_jobs").push({ id: "velho", user_id: "u1", agent_id: "ag1", status: "error", error: "x", label: "antiga", instance_index: 7, input_enc: "{}" });
    h.fake!.tabela("vps_devices").push({ id: "d0", user_id: "u1", job_id: "velho", container: "ig-9", mac: "02:00:00:00:00:09" });
    const res = await enviar(corpo);
    expect(res.status).toBe(200);
    const novos = h.fake!.tabela("vps_devices").filter((d) => d.job_id !== "velho").map((d) => d.container).sort();
    expect(novos).toEqual(["ig-10", "ig-11"]);
  });
});
