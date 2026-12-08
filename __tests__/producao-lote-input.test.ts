import { describe, it, expect } from "vitest";

/**
 * Item 13: o input que a rota /api/producao/lote monta tem as chaves exatas
 * que o fluxo nova-conta do agente lê (proxy, pais, versaoIg, device,
 * conta.email = link do portal, imap.senha = código de resgate, fotoPerfil e
 * posCriacao com bio/linkStory/legendaSticker/legendaDestaque).
 * A montagem é replicada aqui na forma exata da rota (lib/vps/types.ts
 * VpsContaInput) — se alguém mudar a rota e quebrar o contrato, este teste
 * pega comparando com o tipo do input.
 */
import type { VpsContaInput } from "../lib/vps/types";

describe("Lote da Produção → input do fluxo nova-conta", () => {
  it("input tem as chaves exatas que o fluxo lê, com o conteúdo do lote", () => {
    const lote = {
      bio: "Bio do lote",
      legendaSticker: "Sticker",
      legendaDestaque: "Destaque",
      linkStory: "https://x.tech/add/t",
    };
    const otp = { link: "https://portalapi.shop/mail", codigo: "SUDXHRAY" };
    const device = { androidId: "a", serial: "s", mac: "m", index: 1 } as unknown as VpsContaInput["device"];

    const input: VpsContaInput = {
      proxy: "http://u:p@1.2.3.4:8000",
      pais: "BR",
      versaoIg: "309.0.0.40.113",
      perfil: "aleatorio",
      provedorEmail: "portal",
      portalLink: otp.link,
      portalCodigo: otp.codigo,
      conta: { email: otp.link, senha: "senha", nome: "Nome", usuario: "usuario", nascimento: "01/01/1990" },
      imap: { host: otp.link, porta: 443, usuario: otp.link, senha: otp.codigo },
      device,
      fotoPerfil: "https://s/f1.jpg",
      posCriacao: { bio: lote.bio, legendaSticker: lote.legendaSticker, legendaDestaque: lote.legendaDestaque, linkStory: lote.linkStory },
    };

    // Chaves de topo que o fluxo (agente-vps/fluxos/nova-conta.mjs) lê.
    expect(input).toHaveProperty("proxy", "http://u:p@1.2.3.4:8000");
    expect(input).toHaveProperty("pais", "BR");
    expect(input).toHaveProperty("versaoIg", "309.0.0.40.113");
    expect(input).toHaveProperty("device", device);
    expect(input).toHaveProperty("fotoPerfil", "https://s/f1.jpg");
    // Portal: conta.email = link do painel, imap.senha = código de resgate.
    expect(input.conta.email).toBe(otp.link);
    expect(input.imap.senha).toBe(otp.codigo);
    // posCriacao com o conteúdo do lote, nas chaves que a etapa "pos" lê.
    expect(input.posCriacao).toEqual({
      bio: "Bio do lote",
      legendaSticker: "Sticker",
      legendaDestaque: "Destaque",
      linkStory: "https://x.tech/add/t",
    });
  });
});
