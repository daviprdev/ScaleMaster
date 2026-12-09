import { describe, expect, it } from "vitest";
import { AGENTE_PARA_SPEC, VPS_FLUXO_KEYS, expandirEtapasFeitas, progresso } from "../lib/vps/jobs";
import { NOVA_CONTA } from "../agente-vps/fluxos/nova-conta.mjs";
import { CONVITE_FALHOU, ACEITE_FALHOU, CONEXAO_OUTRA_CONTA } from "../agente-vps/fluxos/nova-conta.mjs";

/**
 * NOVA_CONTA + AGENTE_PARA_SPEC (09/12): o spec de 26 etapas renomeou
 * perfil/destaque/link para abrirPerfil/abrirDestaque/tocarLink e passou a
 * mapear as chaves reais do agente antigo (perfil, pos) para os sub-itens.
 */

describe("Produção: renomes evitam colisão com o agente antigo", () => {
  const chaves = (NOVA_CONTA as readonly { chave: string }[]).map((e) => e.chave);

  it("as três chaves renomeadas existem em VPS_FLUXO_KEYS", () => {
    for (const k of ["abrirPerfil", "abrirDestaque", "tocarLink"]) expect(VPS_FLUXO_KEYS).toContain(k);
  });

  it("as três chaves renomeadas existem no agente (NOVA_CONTA)", () => {
    for (const k of ["abrirPerfil", "abrirDestaque", "tocarLink"]) expect(chaves).toContain(k);
  });

  it("perfil/destaque/link (chaves do spec novo) não existem mais em VPS_FLUXO_KEYS nem no agente", () => {
    for (const k of ["perfil", "destaque", "link"]) {
      expect(VPS_FLUXO_KEYS).not.toContain(k);
      expect(chaves).not.toContain(k);
    }
  });

  it("as 9 etapas do bloco OAuth estão nas 26 chaves do agente", () => {
    for (const k of ["convite", "aceitar", "abrirPerfil", "abrirDestaque", "tocarLink", "profissional", "permitir", "confirmar", "aquecer"]) {
      expect(chaves).toContain(k);
    }
  });
});

describe("AGENTE_PARA_SPEC: compat com job antigo (chaves perfil e pos)", () => {
  it("perfil (antigo) expande para foto + abrirPerfil", () => {
    expect(AGENTE_PARA_SPEC.perfil).toEqual(["foto", "abrirPerfil"]);
  });

  it("pos (antigo) expande para bio + story + destacar", () => {
    expect(AGENTE_PARA_SPEC.pos).toEqual(["bio", "story", "destacar"]);
  });

  it("job antigo com steps { perfil: done, pos: done } expande para os 5 sub-itens do spec", () => {
    const feitas = expandirEtapasFeitas(["copiar", "ids", "fingerprint", "geo", "nome", "abrir", "instagram", "rede", "limpar", "email", "cadastro", "perfil", "pos"]);
    for (const k of ["foto", "abrirPerfil", "bio", "story", "destacar"]) expect(feitas.has(k)).toBe(true);
  });

  it("todo alvo em AGENTE_PARA_SPEC é uma chave válida do spec", () => {
    for (const alvo of Object.values(AGENTE_PARA_SPEC)) for (const k of alvo) expect(VPS_FLUXO_KEYS).toContain(k);
  });
});

describe("done do job só depois de confirmar concluído", () => {
  it("steps sem confirmar e status queued/running não devolve criada", () => {
    const steps = VPS_FLUXO_KEYS.slice(0, 22).map((k) => ({ key: k, status: "done" as const, message: null }));
    const p = progresso({ status: "running", steps });
    expect(p.label).not.toBe("Conta criada");
    expect(p.pct).toBeLessThan(100);
  });

  it("status done => a barra marca Conta criada (o agente só marca done no fim do fluxo)", () => {
    const steps = VPS_FLUXO_KEYS.map((k) => ({ key: k, status: "done" as const, message: null }));
    const p = progresso({ status: "done", steps });
    expect(p.pct).toBe(100);
    expect(p.label).toBe("Conta criada");
  });
});

describe("Erros nomeados das 9 etapas", () => {
  it("CONVITE_FALHOU, ACEITE_FALHOU e CONEXAO_OUTRA_CONTA são strings estáveis", () => {
    expect(CONVITE_FALHOU).toBe("CONVITE_FALHOU");
    expect(ACEITE_FALHOU).toBe("ACEITE_FALHOU");
    expect(CONEXAO_OUTRA_CONTA).toBe("CONEXAO_OUTRA_CONTA");
  });
});
