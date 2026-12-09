import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { AGENTE_PARA_SPEC, VPS_FLUXO, VPS_FLUXO_KEYS, ehDescartada, estadoIsolamento, statusVisual, type Isolamento } from "../lib/vps/jobs";
import { ALERTA_ROBO } from "../lib/emulador/jobs";
import { APP_AUSENTE, CONEXAO_OUTRA_CONTA } from "../lib/vps/estruturacao";
import { NOVA_CONTA } from "../agente-vps/fluxos/nova-conta.mjs";
import { TAREFAS } from "../agente-vps/tarefas/index.mjs";

/**
 * Invariantes da aba Produção (spec de 09/12, seções B, D, E, H e K).
 * Testes de arquivo (grep por diretório) + testes de lógica dos helpers novos.
 */

const RAIZ = path.join(__dirname, "..");

function arquivosDoProjeto(raiz: string, extensao: readonly string[]): string[] {
  const ignorar = new Set(["node_modules", ".next", ".open-next", ".git", "out", "dist", "coverage"]);
  const out: string[] = [];
  const andar = (dir: string) => {
    for (const nome of readdirSync(dir)) {
      if (ignorar.has(nome)) continue;
      const full = path.join(dir, nome);
      const s = statSync(full);
      if (s.isDirectory()) andar(full);
      else if (extensao.some((e) => full.endsWith(e))) out.push(full);
    }
  };
  andar(raiz);
  return out;
}

describe("Produção: limpeza (B)", () => {
  const codigo = arquivosDoProjeto(RAIZ, [".ts", ".tsx", ".mjs", ".js"]);
  const semTeste = codigo.filter((f) => !f.includes(`${path.sep}__tests__${path.sep}`));

  it("nenhuma referência ao módulo apagado agente-vps/lib/portal.mjs", () => {
    // O próprio arquivo deste teste cita o nome; procura no código fora de __tests__.
    const refs = semTeste.filter((f) => /\bportal\.mjs\b/.test(readFileSync(f, "utf8")));
    expect(refs).toEqual([]);
  });

  it("nenhum import de agente-adspower ou agente-win", () => {
    const refs: string[] = [];
    for (const f of semTeste) {
      const corpo = readFileSync(f, "utf8");
      if (/from ["']\.{0,2}\/?agente-adspower/.test(corpo) || /from ["']\.{0,2}\/?agente-win/.test(corpo)) refs.push(f);
    }
    expect(refs).toEqual([]);
  });

  it("não existe mais a pasta /app/dashboard/contas-vps", () => {
    let existe = false;
    try {
      statSync(path.join(RAIZ, "app/dashboard/contas-vps"));
      existe = true;
    } catch {}
    expect(existe).toBe(false);
  });

  it("o grep cobre a árvore (há arquivos .mjs no agente-vps)", () => {
    expect(semTeste.some((f) => f.includes(`${path.sep}agente-vps${path.sep}`))).toBe(true);
  });
});

describe("Produção: fluxo e tarefas (D, F)", () => {
  it("VPS_FLUXO tem as 26 chaves do spec, na ordem", () => {
    expect(VPS_FLUXO_KEYS).toEqual([
      "copiar", "ids", "fingerprint", "geo", "nome", "abrir", "instagram", "rede",
      "limpar", "email", "cadastro", "convite", "aceitar", "foto", "bio", "story",
      "destacar", "abrirPerfil", "abrirDestaque", "tocarLink", "profissional", "permitir", "confirmar",
      "aquecer", "sessao", "fechar",
    ]);
    expect(VPS_FLUXO.length).toBe(26);
  });

  it("o agente tem as mesmas 26 chaves", () => {
    expect((NOVA_CONTA as readonly { chave: string }[]).map((e) => e.chave)).toEqual([...VPS_FLUXO_KEYS]);
  });

  it("tarefa meta-convite registrada no agente", () => {
    const meta = (TAREFAS as readonly { nome: string; semInstancia?: boolean }[]).find((t) => t.nome === "meta-convite");
    expect(meta?.semInstancia).toBe(true);
  });

  it("AGENTE_PARA_SPEC não contradiz o spec (só mapa compat)", () => {
    for (const [, alvo] of Object.entries(AGENTE_PARA_SPEC)) {
      for (const k of alvo) expect(VPS_FLUXO_KEYS).toContain(k);
    }
  });
});

describe("Produção: estados visuais (H)", () => {
  const base = { status: "queued" as const, error: null as string | null };
  it("queued/running passam direto", () => {
    expect(statusVisual(base)).toBe("queued");
    expect(statusVisual({ ...base, status: "running" })).toBe("running");
  });
  it("done vira criada (passou pelo confirmar — o agente só marca done no fim)", () => {
    expect(statusVisual({ status: "done", error: null })).toBe("criada");
  });
  it("captcha/@ recusado 5x vira descartada", () => {
    expect(statusVisual({ status: "error", error: ALERTA_ROBO })).toBe("descartada");
  });
  it("proxy morta ou sessão perdida vira caiu", () => {
    expect(statusVisual({ status: "error", error: "PROXY_MORTA: a proxy não respondeu ou é de outro país" })).toBe("caiu");
    expect(statusVisual({ status: "error", error: "SESSAO_PERDIDA" })).toBe("caiu");
  });
  it("outro erro é só error", () => {
    expect(statusVisual({ status: "error", error: "qualquer outro" })).toBe("error");
  });
  it("captcha libera a proxy (ehDescartada true)", () => {
    expect(ehDescartada({ status: "error", error: ALERTA_ROBO })).toBe(true);
  });
});

describe("Produção: isolamento repete (E)", () => {
  const c = (extra: Partial<Isolamento>): Isolamento => ({
    ip: "10.77.0.2", mac: "aa:bb:cc:dd:ee:01", modelo: "Pixel 7", modeloBuild: "Pixel 7/TQ3A", serial: "SER001", androidId: "aid001", ipSaida: "1.1.1.1", ...extra,
  });
  it("IP repetido no lote → repetido (vermelho)", () => {
    const a = c({});
    const b = c({ mac: "aa:bb:cc:dd:ee:02", serial: "SER002", androidId: "aid002", ipSaida: "2.2.2.2", modeloBuild: "Pixel 7/TQ3B" });
    expect(estadoIsolamento(a, [a, b])).toBe("repetido");
  });
  it("MAC repetido → repetido", () => {
    const a = c({});
    const b = c({ ip: "10.77.0.3", serial: "SER002", androidId: "aid002", ipSaida: "2.2.2.2", modeloBuild: "Pixel 7/TQ3B" });
    expect(estadoIsolamento(a, [a, b])).toBe("repetido");
  });
  it("tudo único → unico (verde)", () => {
    const a = c({});
    const b = c({ ip: "10.77.0.3", mac: "aa:bb:cc:dd:ee:02", serial: "SER002", androidId: "aid002", ipSaida: "2.2.2.2", modeloBuild: "Pixel 7/TQ3B" });
    expect(estadoIsolamento(a, [a, b])).toBe("unico");
  });
});

describe("Produção: constantes de erro do spec (K)", () => {
  it("APP_AUSENTE e CONEXAO_OUTRA_CONTA existem e têm valor estável", () => {
    expect(APP_AUSENTE).toBe("APP_AUSENTE");
    expect(CONEXAO_OUTRA_CONTA).toBe("CONEXAO_OUTRA_CONTA");
  });
});
