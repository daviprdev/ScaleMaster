import { describe, it, expect } from "vitest";

describe("CONEXAO_OUTRA_CONTA", () => {
  function verificarAt(textoTela, usernameEsperado) {
    const match = textoTela.match(/@([a-zA-Z0-9_.]+)/);
    if (!match) return { ok: true, motivo: "sem_at_na_tela" };
    if (match[1].toLowerCase() === usernameEsperado.toLowerCase()) {
      return { ok: true, motivo: null };
    }
    return { ok: false, motivo: "CONEXAO_OUTRA_CONTA", encontrado: match[1] };
  }

  it("retorna ok quando @ correto", () => {
    const r = verificarAt("Conectar como @minha_conta_123?", "minha_conta_123");
    expect(r.ok).toBe(true);
  });

  it("retorna ok case-insensitive", () => {
    const r = verificarAt("@MinhaConta", "minhaconta");
    expect(r.ok).toBe(true);
  });

  it("detecta outra conta", () => {
    const r = verificarAt("Conectar como @outra_conta?", "minha_conta");
    expect(r.ok).toBe(false);
    expect(r.motivo).toBe("CONEXAO_OUTRA_CONTA");
    expect(r.encontrado).toBe("outra_conta");
  });

  it("retorna ok se sem @ na tela", () => {
    const r = verificarAt("Deseja continuar?", "minha_conta");
    expect(r.ok).toBe(true);
    expect(r.motivo).toBe("sem_at_na_tela");
  });

  it("lida com texto vazio", () => {
    const r = verificarAt("", "conta");
    expect(r.ok).toBe(true);
  });
});
