import { parseLinhasPortal, parseProxies } from "@/lib/vps/input";
import { chaveProxy } from "@/lib/vps/jobs";
import type { AppMeta, Modelo, PoolMidia, PoolTexto } from "./types";

/**
 * Validação do "Enviar lote" da aba Produção. Puro (roda no navegador e nos
 * testes): quantidade derivada das linhas de OTP válidas, bloqueios por
 * divergência, repetição, pool vazia e campo vazio — cada erro nomeia o campo.
 */

export interface PreviaLote {
  bio: string;
  linkStory: string;
  legendaSticker: string;
  legendaDestaque: string;
}

export interface Contagens {
  quantidade: number;
  otpInvalidas: number;
  otpRepetidas: number;
  proxiesCount: number;
  proxiesRepetidas: number;
}

export type ErrosLote = Partial<Record<"modelo" | "app" | "codigos" | "proxies" | "bio" | "linkStory" | "legendaSticker" | "legendaDestaque" | "poolPerfil" | "poolStory", string>>;

function primeiraTexto(modelo: Modelo | null, pool: PoolTexto): string {
  if (!modelo) return "";
  // O banco guarda legenda_sticker/legenda_destaque; o tipo do cliente usa camelCase: aceita os dois.
  const chaves: string[] = pool === "bio" ? ["bio"] : pool === "legendaSticker" ? ["legenda_sticker", "legendaSticker"] : ["legenda_destaque", "legendaDestaque"];
  const livre = modelo.midias.find((m) => chaves.includes(m.pool) && m.estado === "livre" && m.texto);
  return livre?.texto ?? "";
}

/** Prévia editável pré-preenchida da pool do modelo; o link do story vem do app. */
export function previaDaPool(modelo: Modelo | null, app: AppMeta | null): PreviaLote {
  return {
    bio: primeiraTexto(modelo, "bio"),
    legendaSticker: primeiraTexto(modelo, "legendaSticker"),
    legendaDestaque: primeiraTexto(modelo, "legendaDestaque"),
    linkStory: app?.linkAdd ?? "",
  };
}

/** Contadores ao vivo: quantidade = linhas de OTP válidas; repetições contam à parte. */
export function contagensDe(codigos: string, proxies: string): Contagens {
  const linhas = parseLinhasPortal(codigos);
  const validas = linhas.filter((l) => l !== null) as Array<{ link: string; codigo: string }>;
  const codigosVistos = new Set<string>();
  let otpRepetidas = 0;
  for (const l of validas) {
    const chave = `${l.link}|${l.codigo}`;
    if (codigosVistos.has(chave)) otpRepetidas += 1;
    else codigosVistos.add(chave);
  }
  // dedupe:false: a contagem trata a repetição (parseProxies com dedupe devolve error).
  const lidas = parseProxies(proxies, { dedupe: false });
  const value = "value" in lidas ? lidas.value : [];
  const vistas = new Set<string>();
  let proxiesRepetidas = 0;
  for (const p of value) {
    const chave = chaveProxy(p);
    if (vistas.has(chave)) proxiesRepetidas += 1;
    else vistas.add(chave);
  }
  return {
    quantidade: validas.length,
    otpInvalidas: linhas.length - validas.length,
    otpRepetidas,
    proxiesCount: value.length,
    proxiesRepetidas,
  };
}

/** Fotos livres da pool de perfil/story do modelo (o lote sorteia entre as livres). */
export function fotosLivres(modelo: Modelo | null, pool: PoolMidia): string[] {
  if (!modelo) return [];
  return modelo.midias.filter((m) => m.pool === pool && m.estado === "livre" && m.publicUrl).map((m) => m.publicUrl as string);
}

/**
 * Validação inteira do lote: cada bloqueio do item 17 com a mensagem no campo
 * correspondente (item 18). Objeto vazio = pode enviar.
 */
export function validarLote(args: {
  modelo: Modelo | null;
  app: AppMeta | null;
  codigos: string;
  proxies: string;
  previa: PreviaLote;
}): ErrosLote {
  const erros: ErrosLote = {};
  const c = contagensDe(args.codigos, args.proxies);
  if (!args.modelo) erros.modelo = "Escolha um modelo.";
  else if (!args.modelo.ativo) erros.modelo = "O modelo está inativo.";
  if (!args.app) erros.app = "Escolha um app Meta.";
  else if (!args.app.ativo) erros.app = "O app está inativo.";
  if (c.quantidade === 0) erros.codigos = "Nenhuma linha de OTP válida (formato link | código).";
  else {
    if (c.otpInvalidas > 0) erros.codigos = `${c.otpInvalidas} linha(s) de OTP fora do formato "link | código".`;
    else if (c.otpRepetidas > 0) erros.codigos = `${c.otpRepetidas} código(s) repetido(s) na caixa.`;
  }
  if (c.proxiesCount === 0) erros.proxies = "Nenhuma proxy colada.";
  else if (c.proxiesRepetidas > 0) erros.proxies = `${c.proxiesRepetidas} proxy(ies) repetida(s) (mesmo host:porta:usuário).`;
  else if (c.quantidade > 0 && c.proxiesCount !== c.quantidade) erros.proxies = `${c.proxiesCount} proxy(ies) para ${c.quantidade} conta(s): as quantidades têm que bater.`;
  if (!args.previa.bio.trim()) erros.bio = "Bio vazia: escolha um modelo com bio na pool ou digite uma.";
  if (!args.previa.linkStory.trim()) erros.linkStory = "Link do story vazio: o app Meta traz o link.";
  if (!args.previa.legendaSticker.trim()) erros.legendaSticker = "Legenda do sticker vazia.";
  if (!args.previa.legendaDestaque.trim()) erros.legendaDestaque = "Legenda do destaque vazia.";
  if (args.modelo && fotosLivres(args.modelo, "perfil").length === 0) erros.poolPerfil = "Pool de fotos de perfil vazia: envie fotos no modelo.";
  if (args.modelo && fotosLivres(args.modelo, "story").length === 0) erros.poolStory = "Pool de fotos de story vazia: envie fotos no modelo.";
  return erros;
}
