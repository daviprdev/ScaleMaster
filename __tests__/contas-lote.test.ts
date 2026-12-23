import { describe, it, expect } from "vitest";
import { contarStatus, type ContaResumo } from "@/lib/contas/lote";

function conta(status: string): ContaResumo {
  return {
    id: crypto.randomUUID(),
    status,
    etapa: null,
    usuario: null,
    nome: null,
    erro: null,
    proxy_id: null,
    criado_em: new Date().toISOString(),
    atualizado_em: new Date().toISOString(),
  };
}

describe("contarStatus", () => {
  it("conta corretamente cada bucket", () => {
    const contas: ContaResumo[] = [
      conta("cadastrando"),
      conta("perfil"),
      conta("convidando"),
      conta("aceitando"),
      conta("oauth"),
      conta("aquecendo"),
      conta("aguardando_aceite"),
      conta("cadastrada"),
      conta("conectada"),
      conta("pronta"),
      conta("falha"),
      conta("pendente"),
      conta("pendente"),
    ];

    const c = contarStatus(contas);
    expect(c.rodando).toBe(7);
    expect(c.criadas).toBe(1);
    expect(c.conectadas).toBe(2);
    expect(c.falhas).toBe(1);
    expect(c.pendentes).toBe(2);
    expect(c.total).toBe(13);
  });

  it("retorna zeros para lista vazia", () => {
    const c = contarStatus([]);
    expect(c.total).toBe(0);
    expect(c.rodando).toBe(0);
    expect(c.conectadas).toBe(0);
  });
});
