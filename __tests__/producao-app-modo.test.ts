import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { fakeSupabase } from "./helpers/fake-supabase";
import { appsDoLote, rotuloDoApp, validarLinkAdd } from "../lib/producao/apps";
import type { AppMeta } from "../lib/producao/types";
import { APP_LIVE_DISPENSA, ACEITE_FALHOU, CONVITE_FALHOU, NOVA_CONTA, rodarAceitar, rodarConvite } from "../agente-vps/fluxos/nova-conta.mjs";
import { DESTAQUE_POR_PREFIXO_FALHOU, abrirDestaque, tocarLinkDoDestaque } from "../agente-vps/fluxos/oauth.mjs";
import { OPERADOR_TIMEOUT, TAREFAS_OPERADOR, comNavegador, contextosVivos, definirLancador, publicarDestaqueDoApp } from "../agente-vps/lib/otp.mjs";
import { TAREFAS } from "../agente-vps/tarefas/index.mjs";

/**
 * Itens A–D de 10/12: modo do app (dev/live), limite de testers, link permanente + destaque-do-app,
 * prefixo estrito no destaque e navegador do operador por tarefa (90 s).
 */

const h = vi.hoisted(() => ({ fake: null as ReturnType<typeof import("./helpers/fake-supabase").fakeSupabase> | null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => h.fake!.client }));
vi.mock("@/lib/encrypt", () => ({ encrypt: (s: string) => s, decrypt: (s: string) => s }));

const rotaApps = await import("../app/api/producao/apps/route");
const rotaDestaque = await import("../app/api/producao/apps/destaque/route");
const { syncJobs } = await import("../lib/emulador/sync-jobs");

const LINK = "https://scalemaster.tech/add/tokentok123";
const pedir = (url: string, metodo: string, corpo: unknown) =>
  new Request(url, { method: metodo, body: JSON.stringify(corpo) }) as unknown as NextRequest;

const app = (extra: Partial<AppMeta> = {}): AppMeta => ({
  id: "a1", nome: "App", linkAdd: LINK, perfilDestaque: "host", nomeDestaque: "AQUI", igAppId: "123",
  modo: "dev", contasConectadas: 0, limiteTesters: 25, ativo: true, criadoEm: "", ...extra,
});

beforeEach(() => {
  h.fake = fakeSupabase({
    prod_apps_meta: [{ id: "a1", user_id: "u1", nome: "App", link_add: LINK, perfil_destaque: "host", nome_destaque: "AQUI", modo: "dev", contas_conectadas: 3, limite_testers: 25, ativo: true }],
    emulator_agents: [{ id: "ag1", user_id: "u1", kind: "vps" }],
    emulator_commands: [],
    emulator_jobs: [],
    vps_devices: [],
  });
});

// ── A: modo do app ─────────────────────────────────────────────────────────
describe("A — modo do app no convite/aceitar", () => {
  const conta = { usuario: "nova_conta" };

  it("dev: convite falhando para o job com CONVITE_FALHOU e container mantido", async () => {
    const convidar = vi.fn(async () => {
      throw new Error("OTP_DESLOGADO: painel pediu login");
    });
    const erro = await rodarConvite({ input: { app: { igAppId: "123", modo: "dev" }, conta }, log: () => {} }, { convidar }).catch((e: Error) => e);
    expect(convidar).toHaveBeenCalledOnce();
    expect((erro as Error).message).toMatch(new RegExp(`^${CONVITE_FALHOU}: OTP_DESLOGADO`));
    expect((erro as Error & { manterContainer?: boolean }).manterContainer).toBe(true);
  });

  it("dev sem ID do app: também para (obrigatória), sem chamar o navegador", async () => {
    const convidar = vi.fn();
    const erro = await rodarConvite({ input: { app: { modo: "dev", nome: "App" }, conta } }, { convidar }).catch((e: Error) => e);
    expect((erro as Error).message).toContain(CONVITE_FALHOU);
    expect((erro as Error & { manterContainer?: boolean }).manterContainer).toBe(true);
    expect(convidar).not.toHaveBeenCalled();
  });

  it("app presente sem modo é dev (default do banco)", async () => {
    const convidar = vi.fn(async () => ({ resultado: "ok" }));
    await expect(rodarConvite({ input: { app: { igAppId: "123" }, conta } }, { convidar })).resolves.toBe("ok");
    expect(convidar).toHaveBeenCalledOnce();
  });

  it("live: convite e aceitar logam \"app Live: convite dispensado\" e seguem sem navegador nem aparelho", async () => {
    const logs: string[] = [];
    const convidar = vi.fn();
    const aceitarFn = vi.fn();
    const dispositivo = vi.fn();
    const input = { app: { igAppId: "123", modo: "live" }, conta };
    await expect(rodarConvite({ input, log: (m: string) => logs.push(m) }, { convidar })).resolves.toBe(APP_LIVE_DISPENSA);
    await expect(rodarAceitar({ input, log: (m: string) => logs.push(m), dispositivo }, { aceitarFn })).resolves.toBe(APP_LIVE_DISPENSA);
    expect(logs).toEqual(["app Live: convite dispensado", "app Live: convite dispensado"]);
    expect(convidar).not.toHaveBeenCalled();
    expect(aceitarFn).not.toHaveBeenCalled();
    expect(dispositivo).not.toHaveBeenCalled();
  });

  it("dev: aceitar falhando vira ACEITE_FALHOU com container mantido", async () => {
    const aceitarFn = vi.fn(async () => {
      throw new Error("tela de manage_access não abriu");
    });
    const erro = await rodarAceitar({ input: { app: { igAppId: "123", modo: "dev" }, conta } }, { aceitarFn, montar: async () => ({}) }).catch((e: Error) => e);
    expect((erro as Error).message).toMatch(new RegExp(`^${ACEITE_FALHOU}`));
    expect((erro as Error & { manterContainer?: boolean }).manterContainer).toBe(true);
  });

  it("as etapas convite e aceitar do NOVA_CONTA usam essas regras (live segue pela própria etapa)", async () => {
    const etapa = (k: string) => (NOVA_CONTA as Array<{ chave: string; rodar: (ctx: unknown) => Promise<string> }>).find((e) => e.chave === k)!;
    const input = { app: { igAppId: "123", modo: "live" }, conta };
    await expect(etapa("convite").rodar({ input, log: () => {} })).resolves.toBe(APP_LIVE_DISPENSA);
    await expect(etapa("aceitar").rodar({ input, log: () => {} })).resolves.toBe(APP_LIVE_DISPENSA);
  });
});

// ── B: limite de testers ───────────────────────────────────────────────────
describe("B — limite de testers", () => {
  it("app no limite fica fora do select e volta à parte para o aviso", () => {
    const cheio = app({ id: "a2", nome: "Cheio", contasConectadas: 25, limiteTesters: 25 });
    const livre = app({ id: "a3", nome: "Livre", contasConectadas: 3 });
    const inativo = app({ id: "a4", ativo: false });
    const r = appsDoLote([cheio, livre, inativo]);
    expect(r.disponiveis.map((a) => a.id)).toEqual(["a3"]);
    expect(r.noLimite.map((a) => a.id)).toEqual(["a2"]);
    expect(rotuloDoApp(livre)).toBe("Livre · Dev · 3/25");
    expect(rotuloDoApp(app({ modo: "live" }))).toContain("Live");
  });

  const step = (key: string, status: string) => ({ key, status, message: null });
  const jobRodando = (steps: unknown[]) => ({
    id: "j1", user_id: "u1", agent_id: "ag1", kind: "nova-conta", status: "running", steps,
    input_enc: JSON.stringify({ app: { appId: "a1", modo: "dev" } }),
  });

  it("confirmar que dá certo incrementa contas_conectadas uma vez só", async () => {
    h.fake!.tabela("emulator_jobs").push(jobRodando([step("permitir", "done"), step("confirmar", "running")]));
    const update = { id: "j1", instanceIndex: undefined, prompt: undefined, status: "running" as const, error: null, steps: [step("permitir", "done"), step("confirmar", "done")] as never };
    await syncJobs(h.fake!.client, "ag1", [update], new Set(["j1"]), "2026-12-10T00:00:00Z");
    expect(h.fake!.tabela("prod_apps_meta")[0].contas_conectadas).toBe(4);
    expect(h.fake!.chamadasRpc).toEqual([{ nome: "prod_app_conectada", args: { p_app: "a1", p_user: "u1" } }]);
    // Próximo sync com o mesmo confirmar done (aquecer rodando): não conta de novo.
    await syncJobs(h.fake!.client, "ag1", [{ ...update, steps: [...update.steps, step("aquecer", "running")] as never }], new Set(["j1"]), "2026-12-10T00:01:00Z");
    expect(h.fake!.tabela("prod_apps_meta")[0].contas_conectadas).toBe(4);
  });

  it("confirmar com erro não incrementa", async () => {
    h.fake!.tabela("emulator_jobs").push(jobRodando([step("confirmar", "running")]));
    await syncJobs(h.fake!.client, "ag1", [{ id: "j1", instanceIndex: undefined, prompt: undefined, status: "error", error: "x", steps: [step("confirmar", "error")] as never }], new Set(), "2026-12-10T00:00:00Z");
    expect(h.fake!.tabela("prod_apps_meta")[0].contas_conectadas).toBe(3);
  });

  it("limite e modo editáveis pela rota de apps", async () => {
    const res = await rotaApps.PATCH(pedir("https://scalemaster.tech/api/producao/apps", "PATCH", { id: "00000000-0000-0000-0000-0000000000a1", limiteTesters: 50, modo: "live" }));
    expect(res.status).toBe(200);
    const invalido = await rotaApps.PATCH(pedir("https://scalemaster.tech/api/producao/apps", "PATCH", { id: "00000000-0000-0000-0000-0000000000a1", limiteTesters: 0 }));
    expect(invalido.status).toBe(400);
    const modoRuim = await rotaApps.PATCH(pedir("https://scalemaster.tech/api/producao/apps", "PATCH", { id: "00000000-0000-0000-0000-0000000000a1", modo: "prod" }));
    expect(modoRuim.status).toBe(400);
  });
});

// ── C: link permanente, destaque-do-app e prefixo estrito ──────────────────
describe("C — link permanente e destaque", () => {
  it("link de encurtador e de outro domínio são recusados; o permanente passa", () => {
    expect(validarLinkAdd("https://bit.ly/3abcDEF")).toMatch(/encurtador \(bit\.ly\)/);
    expect(validarLinkAdd("https://tinyurl.com/xyz12345")).toMatch(/encurtador/);
    expect(validarLinkAdd("https://outro.tech/add/tokentok123")).toMatch(/link permanente/);
    expect(validarLinkAdd("http://scalemaster.tech/add/tokentok123")).toMatch(/link permanente/);
    expect(validarLinkAdd(LINK)).toBeNull();
  });

  it("POST /api/producao/apps com encurtador: 400 com a mensagem e nada gravado", async () => {
    const res = await rotaApps.POST(pedir("https://scalemaster.tech/api/producao/apps", "POST", { nome: "Novo", linkAdd: "https://bit.ly/3abcDEF" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("encurtador");
    expect(h.fake!.tabela("prod_apps_meta")).toHaveLength(1);
  });

  it("POST /api/producao/apps com o link permanente: grava modo dev e limite 25 por padrão", async () => {
    const res = await rotaApps.POST(pedir("https://scalemaster.tech/api/producao/apps", "POST", { nome: "Novo", linkAdd: LINK }));
    expect(res.status).toBe(200);
    expect(h.fake!.tabela("prod_apps_meta")[1]).toMatchObject({ nome: "Novo", link_add: LINK, modo: "dev", limite_testers: 25 });
  });

  it("Refazer destaque registra a tarefa destaque-do-app na instância -1 com os dados do app", async () => {
    const id = "00000000-0000-0000-0000-0000000000a1";
    h.fake!.tabela("prod_apps_meta")[0].id = id;
    const res = await rotaDestaque.POST(pedir("https://scalemaster.tech/api/producao/apps/destaque", "POST", { id }));
    expect(res.status).toBe(200);
    const cmds = h.fake!.tabela("emulator_commands");
    expect(cmds).toHaveLength(1);
    expect(cmds[0]).toMatchObject({ agent_id: "ag1", instance_index: -1, action: "task", task: "destaque-do-app", params: { appId: id, perfil: "host", nomeDestaque: "AQUI", link: LINK } });
    cmds[0].status = "queued";
    const repetido = await rotaDestaque.POST(pedir("https://scalemaster.tech/api/producao/apps/destaque", "POST", { id }));
    expect(repetido.status).toBe(409);
  });

  it("a tarefa destaque-do-app está registrada no agente e roda sem container", () => {
    const t = (TAREFAS as Array<{ nome: string; semInstancia?: boolean }>).find((x) => x.nome === "destaque-do-app");
    expect(t?.semInstancia).toBe(true);
  });

  // Faixa com um destaque que não bate com "AQUI".
  const IG = "com.instagram.android";
  const faixaErrada = [
    { pacote: IG, id: "com.instagram.android:id/highlight_title", texto: "Viagem", descricao: "", x: 120, y: 700 },
    { pacote: IG, id: "com.instagram.android:id/highlight_title", texto: "Fotos", descricao: "", x: 320, y: 700 },
  ];

  it("abrirDestaque com prefixo errado para o job com DESTAQUE_POR_PREFIXO_FALHOU (não abre o primeiro)", async () => {
    const d = { tela: vi.fn(async () => faixaErrada), tocar: vi.fn(), focoAtual: vi.fn(async () => "") };
    const erro = await abrirDestaque({ d, log: () => {} }, "AQUI 🔗", { timeoutMs: 10 }).catch((e: Error) => e);
    expect((erro as Error).message).toMatch(new RegExp(`^${DESTAQUE_POR_PREFIXO_FALHOU}`));
    expect((erro as Error).message).toContain('"Viagem"');
    expect((erro as Error & { manterContainer?: boolean }).manterContainer).toBe(true);
    expect(d.tocar).not.toHaveBeenCalled();
  });

  it("tocarLink no perfil com o destaque errado também para (sem tocar no primeiro da faixa)", async () => {
    // Perfil do @host com a faixa: noPerfil precisa de seguidores/publicações na tela.
    const perfil = [
      ...faixaErrada,
      { pacote: IG, id: "com.instagram.android:id/action_bar_title", texto: "host", descricao: "", x: 300, y: 120 },
      { pacote: IG, id: "com.instagram.android:id/row_profile_header_textview_followers_count", texto: "10", descricao: "", x: 600, y: 350 },
      { pacote: IG, id: "com.instagram.android:id/row_profile_header_textview_followers_title", texto: "seguidores", descricao: "", x: 600, y: 390 },
      { pacote: IG, id: "com.instagram.android:id/row_profile_header_textview_post_count", texto: "1", descricao: "", x: 400, y: 350 },
      { pacote: IG, id: "com.instagram.android:id/row_profile_header_textview_post_title", texto: "publicações", descricao: "", x: 400, y: 390 },
    ];
    const d = { tela: vi.fn(async () => perfil), tocar: vi.fn(), focoAtual: vi.fn(async () => ""), arrastar: vi.fn(async () => {}) };
    const erro = await tocarLinkDoDestaque({ d, log: () => {} }, { link: LINK, destaque: "AQUI", perfil: "" }).catch((e: Error) => e);
    expect((erro as Error).message).toMatch(new RegExp(`^${DESTAQUE_POR_PREFIXO_FALHOU}`));
    expect(d.tocar).not.toHaveBeenCalled();
  });
});

// ── D: navegador por tarefa ────────────────────────────────────────────────
describe("D — navegador do operador por tarefa", () => {
  function lancadorFalso() {
    const abertos: Array<{ fechado: boolean }> = [];
    const lancar = vi.fn(async () => {
      const ctx = {
        fechado: false,
        pages: () => [],
        newPage: async () => ({}),
        close: vi.fn(async () => {
          ctx.fechado = true;
        }),
      };
      abertos.push(ctx);
      return ctx;
    });
    return { lancar, abertos };
  }

  it("as quatro tarefas do operador estão nomeadas", () => {
    expect(TAREFAS_OPERADOR).toEqual(["portal_resgatar", "portal_otp", "meta_convite", "destaque-do-app"]);
  });

  it("sucesso: abre no começo, fecha no fim, nenhum contexto vivo depois", async () => {
    const f = lancadorFalso();
    definirLancador(f.lancar);
    try {
      const r = await comNavegador({ tarefa: "meta_convite" }, async () => {
        expect(contextosVivos()).toBe(1);
        return "ok";
      });
      expect(r).toBe("ok");
      expect(f.abertos).toHaveLength(1);
      expect(f.abertos[0].fechado).toBe(true);
      expect(contextosVivos()).toBe(0);
    } finally {
      definirLancador(null);
    }
  });

  it("erro: o contexto fecha do mesmo jeito e o erro sobe", async () => {
    const f = lancadorFalso();
    definirLancador(f.lancar);
    try {
      await expect(
        comNavegador({ tarefa: "portal_resgatar" }, async () => {
          throw new Error("OTP_LAYOUT");
        })
      ).rejects.toThrow("OTP_LAYOUT");
      expect(f.abertos[0].fechado).toBe(true);
      expect(contextosVivos()).toBe(0);
    } finally {
      definirLancador(null);
    }
  });

  it("timeout: fecha o contexto e falha com OPERADOR_TIMEOUT", async () => {
    const f = lancadorFalso();
    definirLancador(f.lancar);
    const logs: string[] = [];
    try {
      const nunca = new Promise(() => {});
      await expect(comNavegador({ tarefa: "destaque-do-app", timeoutMs: 30, log: (m: string) => logs.push(m) }, () => nunca)).rejects.toThrow(
        new RegExp(`^${OPERADOR_TIMEOUT}: destaque-do-app`)
      );
      expect(f.abertos[0].fechado).toBe(true);
      expect(contextosVivos()).toBe(0);
      expect(logs.join(" ")).toContain("fechando o navegador");
    } finally {
      definirLancador(null);
    }
  });

  it("duas tarefas seguidas: um processo por tarefa, nenhum fica vivo entre elas", async () => {
    const f = lancadorFalso();
    definirLancador(f.lancar);
    try {
      await comNavegador({ tarefa: "portal_otp" }, async () => null);
      expect(contextosVivos()).toBe(0);
      await comNavegador({ tarefa: "meta_convite" }, async () => null);
      expect(f.lancar).toHaveBeenCalledTimes(2);
      expect(f.abertos.every((c) => c.fechado)).toBe(true);
    } finally {
      definirLancador(null);
    }
  });

  it("destaque-do-app recusa link de encurtador antes de abrir o navegador", async () => {
    const f = lancadorFalso();
    definirLancador(f.lancar);
    try {
      await expect(publicarDestaqueDoApp({ perfil: "host", nomeDestaque: "AQUI", link: "https://bit.ly/3abcDEF" })).rejects.toThrow(/link fora do formato permanente/);
      expect(f.lancar).not.toHaveBeenCalled();
    } finally {
      definirLancador(null);
    }
  });
});
