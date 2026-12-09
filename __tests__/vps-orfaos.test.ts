import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ORFAO_PARADO_MS, orfaosParaApagar } from "../agente-vps/lib/supervisor.mjs";

/**
 * Supervisor dos órfãos (09/12, causa da acumulação de 100 containers no srv2155190).
 * - Limite baixou de 24 h para 1 h: a função só recebe containers que já não batem
 *   com `conhecidos` nem `ativos`, então 1 h basta.
 * - clonar() na falha do docker create apaga spec, props e volume.
 */

const AGORA = Date.parse("2026-12-09T18:00:00Z");

describe("supervisor.orfaosParaApagar", () => {
  it("ORFAO_PARADO_MS agora é 1 h (24 h deixava órfãos recentes em disco)", () => {
    expect(ORFAO_PARADO_MS).toBe(60 * 60_000);
  });

  it("órfão recente parado há 1 h e 5 min, sem conhecidos nem job, é removido", () => {
    const paradoEm = new Date(AGORA - (60 + 5) * 60_000).toISOString();
    const alvo = { nome: "ig-7", rodando: false, paradoEm, criadoEm: paradoEm };
    expect(orfaosParaApagar([alvo], { conhecidos: [], ativos: [], agora: AGORA })).toEqual([alvo]);
  });

  it("parado há 30 min não é tocado (ainda dentro do limite)", () => {
    const paradoEm = new Date(AGORA - 30 * 60_000).toISOString();
    expect(orfaosParaApagar([{ nome: "ig-7", rodando: false, paradoEm, criadoEm: paradoEm }], { conhecidos: [], ativos: [], agora: AGORA })).toEqual([]);
  });

  it("container em `conhecidos` (linha viva em vps_devices) nunca é órfão", () => {
    const paradoEm = new Date(AGORA - 7 * 24 * 60 * 60_000).toISOString();
    expect(orfaosParaApagar([{ nome: "ig-7", rodando: false, paradoEm, criadoEm: paradoEm }], { conhecidos: ["ig-7"], ativos: [], agora: AGORA })).toEqual([]);
  });

  it("container rodando não é órfão (desliga antes, pelo limparOrfaos)", () => {
    expect(orfaosParaApagar([{ nome: "ig-7", rodando: true, paradoEm: null, criadoEm: new Date(AGORA - 10 * 60_000).toISOString() }], { conhecidos: [], ativos: [], agora: AGORA })).toEqual([]);
  });
});

describe("android.clonar: falha no docker create apaga spec, props e volume", () => {
  it("a função clonar tem try/catch com rmSync(spec), rmSync(props, recursive) e apagarVolume", () => {
    const corpo = readFileSync(path.join(__dirname, "..", "agente-vps", "lib", "android.mjs"), "utf8");
    const alvo = corpo.slice(corpo.indexOf("async clonar("));
    const fim = alvo.indexOf("\n  }\n");
    const trecho = alvo.slice(0, fim);
    expect(trecho).toMatch(/await this\.criarContainer\(spec\)/);
    expect(trecho).toMatch(/rmSync\(arquivoSpec\(alvo\)/);
    expect(trecho).toMatch(/rmSync\(path\.join\(PASTA_PROPS,/);
    expect(trecho).toMatch(/apagarVolume\(spec\.volume\)/);
  });
});
