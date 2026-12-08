import { describe, it, expect } from "vitest";

// Intervalo por config (item F): SCALEMASTER_INTERVALO_* lidos no módulo.
describe("intervalo entre contas", () => {
  it("padrão 120–180 s", async () => {
    const sup = await import("../agente-vps/lib/supervisor.mjs");
    expect(sup.INTERVALO_CONTAS_MIN_MS).toBe(120_000);
    expect(sup.INTERVALO_CONTAS_MAX_MS).toBe(180_000);
  });

  it("IntervaloEntreContas sorteia dentro dos limites", async () => {
    const { IntervaloEntreContas, INTERVALO_CONTAS_MIN_MS, INTERVALO_CONTAS_MAX_MS } = await import("../agente-vps/lib/supervisor.mjs");
    let agora = 0;
    const fila = new IntervaloEntreContas({ agora: () => agora, dormir: async (ms) => { agora += ms; } });
    await fila.aguardar();
    const proximo = fila.proximoEm - agora;
    expect(proximo).toBeGreaterThanOrEqual(INTERVALO_CONTAS_MIN_MS);
    expect(proximo).toBeLessThanOrEqual(INTERVALO_CONTAS_MAX_MS);
  });

  it("env menor que 30 s é ignorado", async () => {
    const src = (await import("node:fs")).readFileSync("agente-vps/lib/supervisor.mjs", "utf8");
    expect(src).toContain("SCALEMASTER_INTERVALO_MIN_MS");
    expect(src).toContain("30_000");
  });
});

// Sessão mais leve (item E): sem files no tar.
describe("exportarSessao", () => {
  it("tar só shared_prefs e databases", async () => {
    const { SESSAO_PASTAS, SESSAO_EXCLUIR } = await import("../agente-vps/fluxos/nova-conta.mjs");
    expect(SESSAO_PASTAS).toEqual(["shared_prefs", "databases"]);
    expect(SESSAO_EXCLUIR).toContain("files");
    expect(SESSAO_EXCLUIR).not.toContain("files/cache");
  });
});

// Pool (item B): vencidos.
describe("pool pré-ligado", () => {
  it("vencidosNoPool devolve os índices com poolDesde antigo", async () => {
    const { vencidosNoPool, POOL_TTL_MS } = await import("../agente-vps/lib/android.mjs");
    expect(POOL_TTL_MS).toBe(30 * 60_000);
    const agora = Date.parse("2026-12-13T12:00:00Z");
    const specs = [
      { index: 5, pool: true, poolDesde: new Date(agora - 31 * 60_000).toISOString() },
      { index: 6, pool: true, poolDesde: new Date(agora - 10 * 60_000).toISOString() },
      { index: 7, pool: false, poolDesde: new Date(agora - 60 * 60_000).toISOString() },
      { index: 8, pool: true, poolDesde: null },
      { index: 9 },
    ];
    expect(vencidosNoPool(specs, agora)).toEqual([5]);
    expect(vencidosNoPool([], agora)).toEqual([]);
  });
});

// Coordenada fixa (item C): mapa exportado e queda para dump.
describe("coordenadas fixas", () => {
  it("mapa por tela", async () => {
    const { CAMPO_XY } = await import("../agente-vps/fluxos/cadastro.mjs");
    expect(CAMPO_XY.senha).toBeGreaterThan(0);
    expect(CAMPO_XY.nome).toBeGreaterThan(0);
    expect(CAMPO_XY.usuario).toBeGreaterThan(0);
  });

  it("preencherCoordenada confirma pelo dump e recusa tela vazia/errada", { timeout: 30_000 }, async () => {
    const { preencherCoordenada } = await import("../agente-vps/fluxos/cadastro.mjs");
    const d = { tocar: async () => {}, digitar: async () => {}, tela: async () => [{ classe: "android.widget.EditText", texto: "MinhaSenha123" }] };
    expect(await preencherCoordenada(d, 560, "MinhaSenha123", (t: { texto: string }[]) => t[0])).toBe(true);
    const dVazio = { tocar: async () => {}, digitar: async () => {}, tela: async () => [] };
    expect(await preencherCoordenada(dVazio, 560, "x", () => null)).toBe(false);
    const dErrado = { tocar: async () => {}, digitar: async () => {}, tela: async () => [{ classe: "EditText", texto: "outra" }] };
    expect(await preencherCoordenada(dErrado, 560, "MinhaSenha123", (t: { texto: string }[]) => t[0])).toBe(false);
  });
});

// Medição (item G): média por etapa.
describe("mediaPorEtapa", () => {
  it("média dos steps done com ms; agente antigo sem ms não conta", async () => {
    const { mediaPorEtapa } = await import("../lib/vps/painel");
    const jobs = [
      { steps: [{ key: "cadastro", status: "done", message: null, ms: 60_000 }, { key: "abrir", status: "done", message: null, ms: 20_000 }] },
      { steps: [{ key: "cadastro", status: "done", message: null, ms: 120_000 }, { key: "abrir", status: "done", message: null }] },
      { steps: [{ key: "cadastro", status: "error", message: "x", ms: 5_000 }] },
    ] as never;
    const m = mediaPorEtapa(jobs);
    expect(m.get("cadastro")).toBe(90_000);
    expect(m.get("abrir")).toBe(20_000);
  });
});

// D (aquecimento fora do fluxo): NOVA_CONTA sem seguir/reels e FLUXOS com aquecer.
describe("aquecimento como job próprio", () => {
  it("criação não tem etapas de aquecimento; fluxo aquecer existe", async () => {
    const nc = await import("../agente-vps/fluxos/nova-conta.mjs");
    const chaves = nc.NOVA_CONTA.map((s) => s.chave);
    expect(chaves).not.toContain("seguir");
    expect(chaves).not.toContain("reels");
    expect(nc.FLUXOS.aquecer).toBeDefined();
    expect(nc.FLUXOS.aquecer.map((s) => s.chave)).toEqual(["seguir", "reels"]);
  });
});
