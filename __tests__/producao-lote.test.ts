import { describe, it, expect } from "vitest";
import { contagensDe, fotosLivres, previaDaPool, validarLote, type PreviaLote } from "../lib/producao/lote";
import { resumoProducao } from "../lib/producao/painel";
import type { AppMeta, Modelo, ModeloMidia } from "../lib/producao/types";
import type { VpsJob } from "../lib/vps/types";

const midia = (extra: Partial<ModeloMidia> & { id: string; pool: ModeloMidia["pool"] }): ModeloMidia => ({
  modeloId: "m1",
  publicUrl: null,
  texto: null,
  estado: "livre",
  jobId: null,
  criadoEm: "2026-12-06T00:00:00Z",
  ...extra,
});

const modelo = (midias: ModeloMidia[], ativo = true): Modelo => ({
  id: "m1",
  nome: "Modelo 1",
  ativo,
  criadoEm: "2026-12-06T00:00:00Z",
  midias,
});

const OTP_OK = "https://portalapi.shop/mail | SUDXHRAY\nhttps://portalapi.shop/mail | OUTROCOD";
const PROX_OK = "1.2.3.4:8000:u1:p1\n5.6.7.8:8000:u2:p2";

const previaCheia: PreviaLote = { bio: "b", linkStory: "https://x.tech/add/t", legendaSticker: "s", legendaDestaque: "d" };

const appAtivo: AppMeta = { id: "a1", nome: "App", linkAdd: "https://scalemaster.tech/add/tokentok", perfilDestaque: "perfil1", nomeDestaque: "D1", igAppId: null, modo: "dev", contasConectadas: 0, limiteTesters: 25, ativo: true, criadoEm: "" };

const base = { modelo: modelo([]), app: appAtivo, codigos: OTP_OK, proxies: PROX_OK, previa: previaCheia };

describe("Produção: contadores", () => {
  it("quantidade derivada das linhas de OTP válidas", () => {
    expect(contagensDe(OTP_OK, PROX_OK)).toMatchObject({ quantidade: 2, otpInvalidas: 0, proxiesCount: 2 });
    expect(contagensDe("", "")).toMatchObject({ quantidade: 0, proxiesCount: 0 });
    // Linha inválida não conta como conta (código com símbolo não passa no formato).
    expect(contagensDe("linha!errada", PROX_OK)).toMatchObject({ quantidade: 0, otpInvalidas: 1 });
  });

  it("código repetido conta; proxies repetidas contam", () => {
    const repetido = "https://portalapi.shop/mail | SUDXHRAY\nhttps://portalapi.shop/mail | SUDXHRAY";
    expect(contagensDe(repetido, PROX_OK)).toMatchObject({ quantidade: 2, otpRepetidas: 1 });
    const mesmaProxy = "1.2.3.4:8000:u1:p1\n1.2.3.4:8000:u1:p1";
    expect(contagensDe(OTP_OK, mesmaProxy)).toMatchObject({ proxiesCount: 2, proxiesRepetidas: 1 });
    // Mesma host:porta com usuário diferente não é repetida.
    const outra = "1.2.3.4:8000:u1:p1\n1.2.3.4:8000:u2:p2";
    expect(contagensDe(OTP_OK, outra).proxiesRepetidas).toBe(0);
  });
});

describe("Produção: bloqueios do lote", () => {
  it("tudo batendo = sem erro", () => {
    const m = modelo([
      midia({ id: "f1", pool: "perfil", publicUrl: "https://s/f1.jpg" }),
      midia({ id: "f2", pool: "story", publicUrl: "https://s/f2.jpg" }),
    ]);
    expect(validarLote({ ...base, modelo: m })).toEqual({});
  });

  it("sem modelo e sem app: erro no campo correspondente", () => {
    const e = validarLote({ ...base, modelo: null, app: null });
    expect(e.modelo).toBeTruthy();
    expect(e.app).toBeTruthy();
  });

  it("modelo e app inativos ficam fora do lote", () => {
    const e = validarLote({ ...base, modelo: modelo([], false), app: { ...appAtivo, ativo: false } });
    expect(e.modelo).toContain("inativo");
    expect(e.app).toContain("inativo");
  });

  it("OTP e proxy em quantidade diferente bloqueia (divergência)", () => {
    const e = validarLote({ ...base, proxies: PROX_OK.split("\n")[0] });
    expect(e.proxies).toContain("2 conta(s)");
  });

  it("código repetido bloqueia com a mensagem no campo", () => {
    const e = validarLote({ ...base, codigos: "https://portalapi.shop/mail | SUDXHRAY\nhttps://portalapi.shop/mail | SUDXHRAY" });
    expect(e.codigos).toContain("repetido");
  });

  it("proxy repetida bloqueia", () => {
    const e = validarLote({ ...base, proxies: "1.2.3.4:8000:u1:p1\n1.2.3.4:8000:u1:p1" });
    expect(e.proxies).toContain("repetida");
  });

  it("pool de mídia vazia bloqueia nomeando a pool", () => {
    const e = validarLote({ ...base, modelo: modelo([]) });
    expect(e.poolPerfil).toContain("perfil");
    expect(e.poolStory).toContain("story");
  });

  it("campo de texto vazio bloqueia com o nome no erro", () => {
    const e = validarLote({ ...base, previa: { bio: "", linkStory: "", legendaSticker: "", legendaDestaque: "" } });
    expect(e.bio).toContain("Bio");
    expect(e.linkStory).toContain("story");
    expect(e.legendaSticker).toContain("sticker");
    expect(e.legendaDestaque).toContain("destaque");
  });
});

describe("Produção: prévia e fotos", () => {
  it("prévia pré-preenchida da pool do modelo e do app", () => {
    const m = modelo([
      midia({ id: "b1", pool: "bio", texto: "Bio da pool" }),
      midia({ id: "ls1", pool: "legendaSticker", texto: "Sticker da pool" }),
      midia({ id: "ld1", pool: "legendaDestaque", texto: "Destaque da pool" }),
    ]);
    const p = previaDaPool(m, appAtivo);
    expect(p).toEqual({ bio: "Bio da pool", legendaSticker: "Sticker da pool", legendaDestaque: "Destaque da pool", linkStory: "https://scalemaster.tech/add/tokentok" });
  });

  it("fotos livres: usadas ficam fora; usada volta ao liberar", () => {
    const m = modelo([
      midia({ id: "f1", pool: "perfil", publicUrl: "https://s/f1.jpg" }),
      midia({ id: "f2", pool: "perfil", publicUrl: "https://s/f2.jpg", estado: "usada" }),
    ]);
    expect(fotosLivres(m, "perfil")).toEqual(["https://s/f1.jpg"]);
    const liberada = modelo([
      midia({ id: "f1", pool: "perfil", publicUrl: "https://s/f1.jpg" }),
      midia({ id: "f2", pool: "perfil", publicUrl: "https://s/f2.jpg" }),
    ]);
    expect(fotosLivres(liberada, "perfil").length).toBe(2);
  });
});

describe("Produção: card de progresso", () => {
  const job = (extra: Partial<VpsJob>): VpsJob => ({
    id: "11111111-1111-4111-8111-111111111111",
    agentId: "a",
    kind: "nova-conta",
    acoes: [],
    label: "maria",
    templateIndex: 0,
    instanceIndex: null,
    steps: [],
    status: "queued",
    error: null,
    prompt: null,
    createdAt: "2026-12-06T00:00:00Z",
    updatedAt: "2026-12-06T00:00:00Z",
    loteId: null,
    pausa: null,
    versaoIg: "309.0.0.40.113",
    proxyHost: null,
    ...extra,
  });

  it("Rodando, Criadas, Falhas e Caídas; zerado sem lote", () => {
    const jobs = [
      job({ status: "running" }),
      job({ id: "2", status: "done" }),
      job({ id: "3", status: "error", error: "etapa falhou" }),
      job({ id: "4", status: "error", error: "Confirme que você não é um robô" }),
    ];
    expect(resumoProducao(jobs)).toMatchObject({ rodando: 1, criadas: 1, falhas: 1, caidas: 1, total: 4 });
    expect(resumoProducao([])).toEqual({ rodando: 0, criadas: 0, falhas: 0, caidas: 0, total: 0 });
  });
});
