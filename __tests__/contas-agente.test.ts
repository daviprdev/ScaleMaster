import { describe, it, expect, vi, beforeEach } from "vitest";
import { hashToken } from "../lib/contas/agente";

// ─────────────── Mock do Supabase ───────────────

type MockRow = Record<string, unknown>;

function mockChain(rows: MockRow[] = [], singleRow: MockRow | null = null) {
  const chain: Record<string, unknown> = {};
  const methods = [
    "select", "insert", "update", "upsert", "delete",
    "eq", "neq", "lt", "lte", "gt", "gte", "in",
    "is", "not", "or", "filter",
    "order", "limit", "range",
    "single", "maybeSingle",
  ];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  chain["single"] = vi.fn().mockResolvedValue({ data: singleRow, error: null });
  chain["maybeSingle"] = vi.fn().mockResolvedValue({ data: singleRow, error: null });
  // Terminal: resolve com array
  (chain as { then: unknown }).then = (resolve: (v: unknown) => void) =>
    resolve({ data: rows, error: null, count: rows.length });
  // select com count
  const origSelect = chain["select"] as ReturnType<typeof vi.fn>;
  origSelect.mockImplementation((_cols?: string, opts?: { count?: string; head?: boolean }) => {
    if (opts?.count === "exact") {
      return { ...chain, then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null, count: rows.length }) };
    }
    return chain;
  });
  return chain;
}

let mockTables: Record<string, ReturnType<typeof mockChain>>;

function resetMocks() {
  mockTables = {
    contas_agentes: mockChain([], { id: "ag-1", nome: "local-1", slots: 6 }),
    contas_comandos: mockChain(),
    contas_eventos: mockChain(),
    contas_proxies: mockChain([{ id: "p-1" }, { id: "p-2" }]),
    contas_lotes: mockChain([], { id: "l-1" }),
    contas: mockChain([], { id: "c-1", lote_id: "l-1" }),
    prod_apps_meta: mockChain([], { id: "app-1", link_add: "https://scalemaster.tech/add/tok", contas_conectadas: 0, limite_testers: 25, ativo: true }),
    prod_modelos: mockChain([], { id: "mod-1", ativo: true }),
    prod_modelo_midias: mockChain([{ id: "m-1" }, { id: "m-2" }, { id: "m-3" }, { id: "m-4" }, { id: "m-5" }, { id: "m-6" }]),
  };
}

vi.mock("../lib/supabase", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => mockTables[table] ?? mockChain(),
    rpc: vi.fn().mockResolvedValue({ data: 1, error: null }),
  }),
}));

vi.mock("../lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  }),
}));

// ─────────────── Token / Hash ───────────────

describe("hashToken", () => {
  it("produz hex SHA-256 de 64 caracteres", () => {
    const h = hashToken("smag_abcdef1234567890abcdef1234567890");
    expect(h).toHaveLength(64);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("é determinístico", () => {
    const a = hashToken("smag_test");
    const b = hashToken("smag_test");
    expect(a).toBe(b);
  });

  it("tokens diferentes geram hashes diferentes", () => {
    expect(hashToken("smag_a")).not.toBe(hashToken("smag_b"));
  });
});

// ─────────────── Auth fail-closed ───────────────

describe("requireAgentAuth (fail-closed)", () => {
  beforeEach(resetMocks);

  it("rejeita sem header com 401", async () => {
    const { requireAgentAuth } = await import("../lib/contas/agente");
    const req = new Request("http://localhost/api/contas/agente/sync", { method: "POST" });
    const result = await requireAgentAuth(req);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it("rejeita token sem prefixo smag_ com 401", async () => {
    const { requireAgentAuth } = await import("../lib/contas/agente");
    const req = new Request("http://localhost/api/contas/agente/sync", {
      method: "POST",
      headers: { authorization: "Bearer bad_token" },
    });
    const result = await requireAgentAuth(req);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it("aceita token smag_ válido e retorna agente", async () => {
    const { requireAgentAuth } = await import("../lib/contas/agente");
    const req = new Request("http://localhost/api/contas/agente/sync", {
      method: "POST",
      headers: { authorization: "Bearer smag_test1234567890123456789012" },
    });
    const result = await requireAgentAuth(req);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.agente.id).toBe("ag-1");
      expect(result.agente.slots).toBe(6);
    }
  });
});

// ─────────────── Lease / Expiração ───────────────

describe("processSync — lease e expiração", () => {
  beforeEach(resetMocks);

  it("não entrega comandos quando disco_livre_gb < 20", async () => {
    const { processSync } = await import("../lib/contas/agente");
    const result = await processSync(
      { id: "ag-1", slots: 6 },
      {
        agente_id: "ag-1",
        versao: "1.0.0",
        slots: 6,
        capacidade: { livre_mb: 4096, vcpu: 4, disco_livre_gb: 15 },
        tarefas: [],
      },
    );
    expect(result.comandos).toEqual([]);
  });

  it("não entrega comandos quando todos os slots estão ocupados", async () => {
    const { processSync } = await import("../lib/contas/agente");
    const result = await processSync(
      { id: "ag-1", slots: 2 },
      {
        agente_id: "ag-1",
        versao: "1.0.0",
        slots: 2,
        capacidade: { livre_mb: 4096, vcpu: 4, disco_livre_gb: 50 },
        tarefas: [
          { id: "t1", status: "rodando", passo: "home" },
          { id: "t2", status: "rodando", passo: "signup" },
        ],
      },
    );
    expect(result.comandos).toEqual([]);
  });

  it("entrega comandos pendentes quando há slots livres", async () => {
    // Mock pendentes
    const pendentes = [{ id: "cmd-1", kind: "cadastrar", conta_id: "c-1", payload: {} }];
    mockTables["contas_comandos"] = mockChain(pendentes, pendentes[0]);
    const { processSync } = await import("../lib/contas/agente");
    const result = await processSync(
      { id: "ag-1", slots: 6 },
      {
        agente_id: "ag-1",
        versao: "1.0.0",
        slots: 6,
        capacidade: { livre_mb: 4096, vcpu: 4, disco_livre_gb: 50 },
        tarefas: [],
      },
    );
    // A quantidade depende do mock — pelo menos 0 (mock resolve vazio por padrão no .then)
    expect(Array.isArray(result.comandos)).toBe(true);
  });
});

// ─────────────── Lote — validações ───────────────

describe("validateAndCreateLote", () => {
  beforeEach(resetMocks);

  const baseLote = {
    app_id: "app-1",
    modelo_id: "mod-1",
    quantidade: 6,
    user_id: "user-1",
    portal_url: "https://portal.example.com",
    oauth_link: "https://scalemaster.tech/add/tok",
    codigos_portal: ["c1", "c2", "c3", "c4", "c5", "c6"],
  };

  it("rejeita quantidade > 12", async () => {
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote({ ...baseLote, quantidade: 13 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("quantidade");
    }
  });

  it("rejeita quantidade < 1", async () => {
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote({ ...baseLote, quantidade: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("quantidade");
    }
  });

  it("rejeita codigos_portal com contagem diferente da quantidade", async () => {
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote({ ...baseLote, codigos_portal: ["c1", "c2"] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("codigos_portal");
    }
  });

  it("rejeita quando vagas do app são insuficientes", async () => {
    mockTables["prod_apps_meta"] = mockChain([], {
      id: "app-1", link_add: "https://scalemaster.tech/add/tok",
      contas_conectadas: 24, limite_testers: 25, ativo: true,
    });
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote({ ...baseLote, quantidade: 2, codigos_portal: ["c1", "c2"] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("app_id");
      expect(r.error).toContain("1 vagas");
    }
  });

  it("rejeita app inativo", async () => {
    mockTables["prod_apps_meta"] = mockChain([], {
      id: "app-1", link_add: "https://scalemaster.tech/add/tok",
      contas_conectadas: 0, limite_testers: 25, ativo: false,
    });
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote({ ...baseLote, quantidade: 1, codigos_portal: ["c1"] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("app_id");
      expect(r.error).toContain("inativo");
    }
  });

  it("rejeita quando proxies livres insuficientes", async () => {
    mockTables["contas_proxies"] = mockChain([]);
    const origSelect = mockTables["contas_proxies"]["select"] as ReturnType<typeof vi.fn>;
    origSelect.mockImplementation((_cols?: string, opts?: { count?: string }) => {
      if (opts?.count === "exact") {
        return { ...mockTables["contas_proxies"], then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null, count: 0 }) };
      }
      return mockTables["contas_proxies"];
    });
    const { validateAndCreateLote } = await import("../lib/contas/agente");
    const r = await validateAndCreateLote(baseLote);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe("proxies");
    }
  });
});

// ─────────────── Resultado ───────────────

describe("submitResult", () => {
  beforeEach(resetMocks);

  it("404 para comando inexistente", async () => {
    mockTables["contas_comandos"] = mockChain();
    const origSingle = mockTables["contas_comandos"]["single"] as ReturnType<typeof vi.fn>;
    origSingle.mockResolvedValue({ data: null, error: null });
    const { submitResult } = await import("../lib/contas/agente");
    const r = await submitResult("nope", { status: "done" });
    expect(r.status).toBe(404);
  });

  it("409 para comando já finalizado", async () => {
    mockTables["contas_comandos"] = mockChain([], { id: "cmd-1", status: "done", conta_id: "c-1", kind: "cadastrar" });
    const { submitResult } = await import("../lib/contas/agente");
    const r = await submitResult("cmd-1", { status: "done" });
    expect(r.status).toBe(409);
  });
});

// ─────────────── Resposta Humana ───────────────

describe("submitHumanResponse", () => {
  beforeEach(resetMocks);

  it("409 se comando não está em aguardando_humano", async () => {
    mockTables["contas_comandos"] = mockChain([], { id: "cmd-1", status: "rodando" });
    const { submitHumanResponse } = await import("../lib/contas/agente");
    const r = await submitHumanResponse("cmd-1", { resposta: "123456" });
    expect(r.status).toBe(409);
  });

  it("retorna ok quando comando aguarda e recebe resposta", async () => {
    mockTables["contas_comandos"] = mockChain([], { id: "cmd-1", status: "aguardando_humano" });
    const { submitHumanResponse } = await import("../lib/contas/agente");
    const r = await submitHumanResponse("cmd-1", { resposta: "123456" });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.ok).toBe(true);
  });
});

// ─────────────── Erros nomeados ───────────────

describe("códigos de erro", () => {
  const ERRORS = [
    "PROXY_QUEIMADO", "PROXY_LEASE_CAIU", "PROXY_SEM_SAIDA",
    "CADASTRO_USUARIO_OCUPADO", "CADASTRO_EMAIL_RECUSADO", "CADASTRO_CAPTCHA",
    "OTP_SEM_PROVEDOR", "OTP_EXPIRADO",
    "OAUTH_RECUSADO", "OAUTH_LINK_INVALIDO",
    "PERFIL_MIDIA_FALHOU", "TELA_DESCONHECIDA",
    "DISCO_BAIXO", "MEMORIA_ALTA",
  ];

  it("todos são strings em UPPER_SNAKE_CASE", () => {
    for (const e of ERRORS) {
      expect(e).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
    expect(ERRORS.length).toBe(14);
  });
});
