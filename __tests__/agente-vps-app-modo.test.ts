import { describe, expect, it, vi } from "vitest";
import { APP_LIVE_DISPENSA, ACEITE_FALHOU, CONVITE_FALHOU, NOVA_CONTA, rodarAceitar, rodarConvite } from "../agente-vps/fluxos/nova-conta.mjs";
import { DESTAQUE_POR_PREFIXO_FALHOU, abrirDestaque, tocarLinkDoDestaque } from "../agente-vps/fluxos/oauth.mjs";
import { OPERADOR_TIMEOUT, TAREFAS_OPERADOR, comNavegador, contextosVivos, definirLancador, publicarDestaqueDoApp } from "../agente-vps/lib/otp.mjs";
import { TAREFAS } from "../agente-vps/tarefas/index.mjs";

/**
 * agente-vps: modo do app (dev/live) no convite/aceitar, prefixo estrito no destaque e
 * navegador do operador por tarefa (90 s). A parte do SaaS saiu com a aba Produção (19/12).
 */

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

// ── C: link permanente, destaque-do-app e prefixo estrito ──────────────────
const LINK = "https://scalemaster.tech/add/tokentok123";

describe("C — destaque do app", () => {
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
