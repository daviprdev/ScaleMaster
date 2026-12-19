import { describe, expect, it, vi } from "vitest";
import { ACEITE_FALHOU, ACEITE_TENTATIVAS, JA_ERA_PROFISSIONAL, NOVA_CONTA, aceitarComEspera, permitirComPagina } from "../agente-vps/fluxos/nova-conta.mjs";
import { paginaDeLoginMeta } from "../agente-vps/lib/otp.mjs";

describe("meta-convite: tela de login da Meta vira OTP_DESLOGADO", () => {
  it("reconhece as telas de login (inclusive a loginpage do business, 10/12)", () => {
    expect(paginaDeLoginMeta("https://business.facebook.com/business/loginpage/?next=https%3A%2F%2Fdevelopers.facebook.com%2Fapps%2F1%2Froles%2Froles%2F")).toBe(true);
    expect(paginaDeLoginMeta("https://www.facebook.com/login.php?next=x")).toBe(true);
    expect(paginaDeLoginMeta("https://www.facebook.com/login/?next=x")).toBe(true);
    expect(paginaDeLoginMeta("https://m.facebook.com/login")).toBe(true);
  });

  it("painel do app e outros domínios não são login", () => {
    expect(paginaDeLoginMeta("https://developers.facebook.com/apps/29415721201449674/roles/roles/")).toBe(false);
    expect(paginaDeLoginMeta("https://evil.example/login")).toBe(false);
    expect(paginaDeLoginMeta("não é url")).toBe(false);
  });
});

/**
 * Ordem do OAuth no NOVA_CONTA (10/12):
 * C) `permitir` reabre a página do link (o `profissional` fecha ela) antes do consentimento;
 * D) `aceitar` espera o convite: 4 tentativas, 45 s entre elas, ACEITE_FALHOU só no fim.
 */

const app = { igAppId: "123", nome: "App", perfilDestaque: "perfil1", nomeDestaque: "D1", link: "https://x.tech/add/t" };

describe("C) permitir depois do profissional", () => {
  it("chama a garantia de página com o alvo do app ANTES do consentimento", async () => {
    const ordem: string[] = [];
    const garantir = vi.fn(async () => void ordem.push("garantir"));
    const consentirFn = vi.fn(async () => (ordem.push("consentir"), "permitido para @u"));
    const r = await permitirComPagina({ log: () => {} }, { app, usuario: "u", profissional: "conta profissional (Criador)" }, { garantir, consentirFn });
    expect(r).toBe("permitido para @u");
    expect(ordem).toEqual(["garantir", "consentir"]);
    expect(garantir).toHaveBeenCalledWith(expect.anything(), { link: app.link, destaque: "D1", perfil: "perfil1" });
  });

  it("job retomado no permitir (sem resultado do profissional): reabre também", async () => {
    const garantir = vi.fn(async () => {});
    await permitirComPagina({}, { app, usuario: "u" }, { garantir, consentirFn: async () => "ok" });
    expect(garantir).toHaveBeenCalledTimes(1);
  });

  it(`"${JA_ERA_PROFISSIONAL}": não navega, só consente`, async () => {
    const garantir = vi.fn(async () => {});
    const consentirFn = vi.fn(async () => "ok");
    await permitirComPagina({}, { app, usuario: "u", profissional: JA_ERA_PROFISSIONAL }, { garantir, consentirFn });
    expect(garantir).not.toHaveBeenCalled();
    expect(consentirFn).toHaveBeenCalledTimes(1);
  });

  it("a etapa profissional grava o resultado no estado para o permitir ler", () => {
    const chaves = NOVA_CONTA.map((e: { chave: string }) => e.chave);
    expect(chaves.indexOf("profissional")).toBeLessThan(chaves.indexOf("permitir"));
    expect(String(NOVA_CONTA.find((e: { chave: string }) => e.chave === "profissional")?.rodar)).toContain("estado.profissional");
  });
});

describe("D) aceitar com espera real", () => {
  const vazio = "nenhum convite pendente (já aceito?) (app \"App\") · pelo navegador do Instagram";
  const aceito = "1 convite de testador aceito (app \"App\") · pelo navegador do Instagram";

  it("3 tentativas vazias e a 4ª com convite = sucesso; reabre a página a cada tentativa e loga n/4", async () => {
    const aceitar = vi.fn().mockResolvedValueOnce(vazio).mockResolvedValueOnce(vazio).mockResolvedValueOnce(vazio).mockResolvedValueOnce(aceito);
    const dormir = vi.fn(async () => {});
    const logs: string[] = [];
    const r = await aceitarComEspera({ log: (m: string) => logs.push(m) }, { conta: null, app }, { aceitar, dormir });
    expect(r).toContain("1 convite de testador aceito");
    expect(r).toContain("tentativa 4/4");
    expect(aceitar).toHaveBeenCalledTimes(4);
    expect(dormir).toHaveBeenCalledTimes(3);
    expect(dormir).toHaveBeenCalledWith(45_000);
    expect(logs.filter((l) => l.startsWith("convite ainda não apareceu"))).toEqual([
      expect.stringContaining("(1/4)"),
      expect.stringContaining("(2/4)"),
      expect.stringContaining("(3/4)"),
    ]);
  });

  it("4 tentativas vazias = ACEITE_FALHOU com manterContainer (job para, container fica)", async () => {
    const aceitar = vi.fn().mockResolvedValue(vazio);
    const dormir = vi.fn(async () => {});
    const erro = await aceitarComEspera({}, { app }, { aceitar, dormir }).catch((e: Error & { manterContainer?: boolean }) => e);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message.startsWith(`${ACEITE_FALHOU}:`)).toBe(true);
    expect((erro as { manterContainer?: boolean }).manterContainer).toBe(true);
    expect(aceitar).toHaveBeenCalledTimes(ACEITE_TENTATIVAS);
    expect(dormir).toHaveBeenCalledTimes(ACEITE_TENTATIVAS - 1);
  });

  it("página que não abre numa tentativa conta como vazia e tenta de novo", async () => {
    const aceitar = vi.fn().mockRejectedValueOnce(new Error("manage_access não carregou")).mockResolvedValueOnce(aceito);
    const r = await aceitarComEspera({}, { app }, { aceitar, dormir: async () => {} });
    expect(r).toContain("tentativa 2/4");
  });

  it("1ª tentativa com convite não espera nada", async () => {
    const dormir = vi.fn(async () => {});
    expect(await aceitarComEspera({}, { app }, { aceitar: async () => aceito, dormir })).toBe(aceito);
    expect(dormir).not.toHaveBeenCalled();
  });
});
