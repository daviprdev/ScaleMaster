import { chaveProxy } from "./jobs";
import type { DevicePerfil, ProvedorEmail, VpsContaDados } from "./types";

/**
 * Validação do formulário "Enviar lote" da aba Contas VPS. Puro (sem undici):
 * roda no navegador para avisar antes de enviar e no servidor para valer.
 */

export const LOTE_MIN = 1;
export const LOTE_MAX = 50; // decisão (13/11): era 20; o dono manda 50 por vez e a rede do lote tem 250 IPs

const PERFIS: ReadonlySet<string> = new Set<DevicePerfil>(["aleatorio", "pixel7", "sm-a546e", "moto-g84"]);
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const BIRTH_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const PAIS_RE = /^[A-Z]{2}$/;
const VERSAO_IG_RE = /^[0-9][0-9A-Za-z.\-_]{0,30}$/;
const ASCII_RE = /^[\x20-\x7E]*$/;
const PROVEDORES: ReadonlySet<string> = new Set<ProvedorEmail>(["portal", "mailtm", "imap", "manual"]);
/** Código de resgate do portal (hstock): 6 a 12 letras/números. */
const CODIGO_PORTAL_RE = /^[A-Za-z0-9]{6,12}$/;
export const PORTAL_PADRAO = "https://portalapi.shop/mail";

export function provedorEmailValido(valor: unknown): valor is ProvedorEmail {
  return typeof valor === "string" && PROVEDORES.has(valor);
}

/** Link do portal: https, host com ponto, sem usuário/senha nem espaço. */
export function linkPortalValido(link: string): boolean {
  if (!/^https:\/\/\S+$/.test(link) || link.length > 200) return false;
  try {
    const u = new URL(link);
    return u.protocol === "https:" && u.hostname.includes(".") && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function codigoPortalValido(codigo: string): boolean {
  return CODIGO_PORTAL_RE.test(codigo);
}

/**
 * Uma linha do hstock: "https://portalapi.shop/mail | SUDXHRAY" (também aceita
 * só o código, com o link padrão, ou "link codigo" separado por espaço). null =
 * não é uma linha do portal.
 */
export function parseLinhaPortal(raw: unknown): { link: string; codigo: string } | null {
  const linha = typeof raw === "string" ? raw.trim().replace(/[,;]\s*$/, "") : "";
  if (!linha || !ASCII_RE.test(linha)) return null;
  const partes = linha
    .split(/\s*\|\s*|\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length === 1) {
    const codigo = partes[0].toUpperCase();
    return codigoPortalValido(codigo) ? { link: PORTAL_PADRAO, codigo } : null;
  }
  if (partes.length !== 2) return null;
  const [a, b] = partes;
  const link = /^https?:\/\//i.test(a) ? a : /^https?:\/\//i.test(b) ? b : null;
  const codigo = (link === a ? b : a).toUpperCase();
  if (!link || !linkPortalValido(link) || !codigoPortalValido(codigo)) return null;
  return { link, codigo };
}

/** Várias linhas do hstock coladas (uma por conta), ignorando as vazias. */
export function parseLinhasPortal(raw: string): Array<{ link: string; codigo: string } | null> {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => parseLinhaPortal(l));
}

export function field(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function hostValido(host: string): boolean {
  const m = IPV4_RE.exec(host);
  if (m) return m.slice(1).every((p) => Number(p) <= 255);
  return HOST_RE.test(host) && host.includes(".");
}

export function portaValida(porta: string | number): boolean {
  const n = typeof porta === "number" ? porta : /^\d{1,5}$/.test(porta) ? Number(porta) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

export type TipoProxy = "http" | "socks5";

export interface ProxyLida {
  /** http://usuario:senha@host:porta ou socks5h://usuario:senha@host:porta (socks5h: o DNS sai pela proxy). */
  url: string;
  host: string;
  porta: number;
  /** Usuário da proxy (entra na chave de dedupe host:porta:usuário) — com sessão, o usuário DERIVADO. */
  usuario: string;
  /** País (ISO-2) quando a linha trouxe um 5º campo; senão null (vale o do lote). */
  pais: string | null;
  tipo: TipoProxy;
  /** Sessão fixa (8 hex) quando o lote usa sufixo de sessão. */
  sessao?: string;
  /** Linha da caixa de proxies (1…n) de onde a credencial base veio. */
  linhaBase?: number;
}

/** Esquema da URL por tipo: SOCKS5 vai como socks5h (curl resolve o nome pela proxy). */
export function esquemaDoTipo(tipo: TipoProxy): "http" | "socks5h" {
  return tipo === "socks5" ? "socks5h" : "http";
}

/** Tipo de uma URL de proxy gravada (socks5/socks5h = socks5; o resto = http). */
export function tipoDaUrl(url: string | null | undefined): TipoProxy {
  return /^socks5h?:\/\//i.test(String(url ?? "")) ? "socks5" : "http";
}

export function parseTipoProxy(raw: unknown, padrao: TipoProxy = "http"): TipoProxy {
  return raw === "socks5" || raw === "http" ? raw : padrao;
}

/** Sessão fixa (16/11): o sufixo vai no usuário base; {sessao} vira 8 hex únicos por conta. */
export const SUFIXO_PADRAO = "-session-{sessao}";
export const SESSAO_RE = /^[0-9a-f]{8}$/;
export const AVISO_ROTACAO = "Sem sufixo de sessão: rotação — as contas vão trocar de IP.";

/** 8 caracteres hexadecimais aleatórios (crypto do navegador ou do Node). */
export function novaSessao(): string {
  const b = new Uint8Array(4);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Sufixo de sessão: vazio (sem sessão) ou com {sessao}, ASCII sem espaço, ":" nem "@", até 60 caracteres. */
export function parseSufixo(raw: unknown): { value: string } | { error: string } {
  const sufixo = typeof raw === "string" ? raw.trim() : "";
  if (!sufixo) return { value: "" };
  if (sufixo.length > 60 || !/^[\x21-\x7E]+$/.test(sufixo) || /[:@/]/.test(sufixo)) return { error: "Sufixo de sessão sem espaço, \":\", \"@\" nem \"/\" (até 60 caracteres)." };
  if (!sufixo.includes("{sessao}")) return { error: "O sufixo de sessão precisa ter {sessao} (ex.: -session-{sessao})." };
  return { value: sufixo };
}

/** Usuário base + sufixo com a sessão no lugar de {sessao}. */
export function derivarUsuario(base: string, sufixo: string, sessao: string): string {
  return sufixo ? `${base}${sufixo.split("{sessao}").join(sessao)}` : base;
}

/** Proxy da conta: a base com o usuário derivado (mesmo host, porta, senha e tipo). */
export function derivarProxy(base: ProxyLida, sufixo: string, sessao: string): ProxyLida {
  const u = new URL(base.url);
  const usuario = derivarUsuario(base.usuario, sufixo, sessao);
  const senha = decodeURIComponent(u.password);
  const url = `${esquemaDoTipo(base.tipo)}://${encodeURIComponent(usuario)}:${encodeURIComponent(senha)}@${base.host}:${base.porta}`;
  return { ...base, url, usuario, sessao };
}

/**
 * Sessões do lote: as que vieram do "Testar todas" (válidas, sem repetir) e
 * novas até `quantidade`. Nunca repete dentro do lote.
 */
export function sessoesDoLote(quantidade: number, dadas: unknown, gerar: () => string = novaSessao): string[] {
  const out: string[] = [];
  const vistas = new Set<string>();
  for (const s of Array.isArray(dadas) ? dadas : []) {
    if (out.length >= quantidade) break;
    if (typeof s === "string" && SESSAO_RE.test(s) && !vistas.has(s)) {
      vistas.add(s);
      out.push(s);
    }
  }
  while (out.length < quantidade) {
    const s = gerar();
    if (!SESSAO_RE.test(s) || vistas.has(s)) continue;
    vistas.add(s);
    out.push(s);
  }
  return out;
}

/** Sessões de reserva (cobrem as que morrerem no teste da importação): 20% do lote, de 2 a 10. */
export function reservasDeSessao(quantidade: number): number {
  return Math.min(10, Math.max(2, Math.ceil(quantidade * 0.2)));
}

/**
 * Uma linha da caixa de proxies: host:porta:usuário:senha (opcional :PAÍS no
 * fim), ou usuário:senha@host:porta, ou a URL http://usuário:senha@host:porta.
 * null = inválida.
 */
export function parseProxy(raw: string, tipoPadrao: TipoProxy = "http"): ProxyLida | null {
  const linha = raw.trim().replace(/[,;]\s*$/, "");
  if (!linha || linha.length > 300 || !ASCII_RE.test(linha)) return null;

  const montar = (host: string, porta: string, usuario: string, senha: string, pais: string | null, tipo: TipoProxy = tipoPadrao): ProxyLida | null => {
    if (!hostValido(host) || !portaValida(porta) || !usuario || !senha) return null;
    if (pais !== null && !PAIS_RE.test(pais)) return null;
    const url = `${esquemaDoTipo(tipo)}://${encodeURIComponent(usuario)}:${encodeURIComponent(senha)}@${host.toLowerCase()}:${Number(porta)}`;
    return { url, host: host.toLowerCase(), porta: Number(porta), usuario, pais, tipo };
  };

  if (linha.includes("://")) {
    let u: URL;
    let usuario: string;
    let senha: string;
    try {
      u = new URL(linha);
      // "%" solto no usuário/senha passa pelo new URL e estoura só no decode.
      usuario = decodeURIComponent(u.username);
      senha = decodeURIComponent(u.password);
    } catch {
      return null;
    }
    // O esquema da linha manda no tipo (socks5://, socks5h://, http://).
    if (/^socks5h?:$/.test(u.protocol)) return montar(u.hostname, u.port, usuario, senha, null, "socks5");
    if (!/^https?:$/.test(u.protocol)) return null;
    return montar(u.hostname, u.port, usuario, senha, null, "http");
  }

  if (linha.includes("@")) {
    const [esq, dir] = linha.split("@");
    const lp = (esq ?? "").split(":");
    const rp = (dir ?? "").split(":");
    if (lp.length === 2 && rp.length === 2) {
      if (hostValido(rp[0]) && portaValida(rp[1])) return montar(rp[0], rp[1], lp[0], lp[1], null);
      if (hostValido(lp[0]) && portaValida(lp[1])) return montar(lp[0], lp[1], rp[0], rp[1], null);
    }
    return null;
  }

  const partes = linha.split(":");
  if (partes.length === 4) return montar(partes[0], partes[1], partes[2], partes[3], null);
  if (partes.length === 5) return montar(partes[0], partes[1], partes[2], partes[3], partes[4].toUpperCase());
  return null;
}

/**
 * A caixa inteira: uma proxy por linha, sem linha vazia contar. Dedupe por
 * host:porta:usuário: o mesmo usuário na mesma host:porta bloqueia; a mesma
 * host:porta com usuários diferentes (gateway rotativo) só gera aviso.
 */
export function parseProxies(raw: unknown, { tipo = "http", dedupe = true }: { tipo?: TipoProxy; dedupe?: boolean } = {}): { value: ProxyLida[]; avisos: string[] } | { error: string } {
  const linhas = (Array.isArray(raw) ? raw.map((l) => (typeof l === "string" ? l : "")) : typeof raw === "string" ? raw.split(/\r?\n/) : [])
    .map((l) => l.trim())
    .filter(Boolean);
  const out: ProxyLida[] = [];
  const vistas = new Map<string, number>();
  const porHost = new Map<string, number[]>();
  for (const [i, linha] of linhas.entries()) {
    const lida = parseProxy(linha, tipo);
    if (!lida) return { error: `Proxy da linha ${i + 1} no formato host:porta:usuário:senha ou usuário:senha@host:porta.` };
    const p: ProxyLida = { ...lida, linhaBase: i + 1 };
    const chave = chaveProxy(p);
    const antes = vistas.get(chave);
    // Com sufixo de sessão a linha é só a credencial BASE: a mesma base em duas linhas não colide (o dedupe é na derivada).
    if (antes !== undefined && dedupe) {
      return { error: `A proxy ${p.host}:${p.porta} com o usuário ${p.usuario} aparece nas linhas ${antes + 1} e ${i + 1}: cada conta precisa da sua.` };
    }
    vistas.set(chave, i);
    const hp = `${p.host}:${p.porta}`;
    porHost.set(hp, [...(porHost.get(hp) ?? []), i + 1]);
    out.push(p);
  }
  const avisos = [...porHost.entries()]
    .filter(([, ls]) => ls.length > 1)
    .map(([hp, ls]) => `A proxy ${hp} aparece nas linhas ${ls.join(", ")} com usuários diferentes: segue, cada linha conta como uma proxy.`);
  return { value: out, avisos };
}

/**
 * Uma linha de conta do lote. Senhas e nome sem acento (o Android digita por
 * input text). A validação do e-mail depende do provedor: `portal` exige link
 * https + código de resgate (uma linha "link | codigo" colada no campo do
 * e-mail é separada aqui), `imap` host/porta/senha, `mailtm` endereço + senha,
 * `manual` só o endereço. Sem provedor = imap (contas antigas).
 */
export function parseConta(raw: unknown, linha: number): { value: VpsContaDados } | { error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const provedorBruto = field(r.provedorEmail, 10).toLowerCase() || "imap";
  if (!provedorEmailValido(provedorBruto)) return { error: `Conta ${linha}: provedor de e-mail desconhecido.` };
  const value: VpsContaDados = {
    provedorEmail: provedorBruto,
    email: field(r.email, 200),
    senhaEmail: field(r.senhaEmail, 200),
    imapHost: field(r.imapHost, 253).toLowerCase(),
    imapPorta: Number(field(r.imapPorta, 5) || 993),
    senhaIg: field(r.senhaIg, 100),
    nome: field(r.nome, 60),
    usuario: field(r.usuario, 30).replace(/^@/, ""),
    nascimento: field(r.nascimento, 10),
  };
  const onde = `Conta ${linha}: `;
  if (value.provedorEmail === "portal") {
    // "link | codigo" colado inteiro no campo do link: separa (o código da linha vale sobre o campo).
    const lida = value.email.includes("|") || (!value.senhaEmail && !/^https?:\/\//i.test(value.email)) ? parseLinhaPortal(value.email) : null;
    if (lida) {
      value.email = lida.link;
      value.senhaEmail = lida.codigo;
    }
    value.senhaEmail = value.senhaEmail.toUpperCase();
    if (!linkPortalValido(value.email)) return { error: `${onde}informe o link do portal (https://…).` };
    if (!codigoPortalValido(value.senhaEmail)) return { error: `${onde}código de resgate com 6 a 12 letras/números.` };
    value.imapHost = "";
    value.imapPorta = 0;
  } else {
    value.email = value.email.slice(0, 100).toLowerCase();
    if (!EMAIL_RE.test(value.email)) return { error: `${onde}informe o e-mail.` };
    if (value.provedorEmail === "manual") {
      if (!ASCII_RE.test(value.senhaEmail)) return { error: `${onde}a senha do e-mail não pode ter acento nem emoji.` };
      value.imapHost = "";
      value.imapPorta = 0;
    } else if (value.provedorEmail === "mailtm") {
      if (!value.senhaEmail) return { error: `${onde}informe a senha da conta no mail.tm.` };
      if (!ASCII_RE.test(value.senhaEmail)) return { error: `${onde}a senha do e-mail não pode ter acento nem emoji.` };
      value.imapHost = "";
      value.imapPorta = 0;
    } else {
      if (!value.senhaEmail) return { error: `${onde}informe a senha do e-mail (ou a senha de app do IMAP).` };
      if (!ASCII_RE.test(value.senhaEmail)) return { error: `${onde}a senha do e-mail não pode ter acento nem emoji.` };
      if (!value.imapHost) value.imapHost = imapPadrao(value.email);
      if (!hostValido(value.imapHost)) return { error: `${onde}host IMAP inválido.` };
      if (!portaValida(value.imapPorta)) return { error: `${onde}porta IMAP inválida.` };
    }
  }
  if (value.senhaIg.length < 6) return { error: `${onde}a senha do Instagram precisa de pelo menos 6 caracteres.` };
  if (!ASCII_RE.test(value.senhaIg)) return { error: `${onde}a senha do Instagram não pode ter acento nem emoji.` };
  if (!value.nome) return { error: `${onde}informe o nome completo.` };
  if (!ASCII_RE.test(value.nome)) return { error: `${onde}o nome não pode ter acento nem emoji.` };
  if (value.usuario && !USERNAME_RE.test(value.usuario)) {
    return { error: `${onde}usuário do Instagram só com letras, números, ponto e _ (até 30).` };
  }
  const m = BIRTH_RE.exec(value.nascimento);
  const date = m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
  if (!m || !date || date.getDate() !== Number(m[1]) || date.getMonth() !== Number(m[2]) - 1) {
    return { error: `${onde}data de nascimento no formato dd/mm/aaaa.` };
  }
  const ano = Number(m[3]);
  if (ano < 1940 || ano > new Date().getFullYear() - 16) return { error: `${onde}data de nascimento fora do esperado.` };
  return { value };
}

/** Host IMAP pelo domínio do e-mail, quando o formulário não informa. */
export function imapPadrao(email: string): string {
  const dominio = email.split("@")[1] ?? "";
  if (/^(gmail\.com|googlemail\.com)$/.test(dominio)) return "imap.gmail.com";
  if (/^(outlook\.com|hotmail\.com|live\.com|msn\.com)$/.test(dominio)) return "outlook.office365.com";
  if (/^(yahoo\.com|yahoo\.com\.br|ymail\.com)$/.test(dominio)) return "imap.mail.yahoo.com";
  if (/^(icloud\.com|me\.com|mac\.com)$/.test(dominio)) return "imap.mail.me.com";
  return dominio ? `imap.${dominio}` : "";
}

export interface LoteInput {
  agentId: string;
  quantidade: number;
  proxies: ProxyLida[];
  /** Todas as proxies coladas, na ordem (16/11: o teste de vida escolhe as vivas entre elas; as excedentes cobrem as mortas). */
  proxiesTodas: ProxyLida[];
  perfil: DevicePerfil;
  versaoIg: string;
  /** País padrão das proxies (ISO-2), para as linhas sem o 5º campo. */
  pais: string;
  /**
   * Uma por conta. Com `codigos` (formulário novo) só vêm provedor portal, link e
   * código; nome, @, senha e nascimento ficam vazios e o servidor gera
   * (lib/vps/pessoa.ts). Com `conta` (API antiga) vêm completas.
   */
  contas: VpsContaDados[];
  /** true = o servidor gera nome, @, senha e nascimento. */
  gerarPessoa: boolean;
  /** Avisos que não bloqueiam (mesma host:porta com usuários diferentes; sem sufixo = rotação). */
  avisos: string[];
  /** Tipo das proxies do lote (SOCKS5 vai como socks5h). */
  tipo: TipoProxy;
  /** Sufixo de sessão ("" = sem sessão fixa: cada linha é a proxy de uma conta). */
  sufixo: string;
  /** Pós-criação (06/12, opcional): bio e story aplicados pelo agente depois do perfil. */
  posCriacao: PosCriacao;
}

/**
 * Corpo do POST /api/vps/contas. `versoes` = APKs que a VPS listou (vazio =
 * aceita qualquer versão bem formada, a VPS avisa se não tiver).
 *
 * Formulário novo: `codigos` = linhas do hstock ("link | código", uma por
 * conta); a quantidade é o número de linhas. `tipo` = socks5 | http. Com
 * `sufixo` (ex.: -session-{sessao}) as linhas de proxy são credenciais base e
 * cada conta ganha uma sessão exclusiva (`sessoes` do "Testar todas" ou
 * novas); sem sufixo as proxies têm de ser pelo menos tantas quanto as contas
 * (as excedentes cobrem as mortas, na ordem). API antiga: `quantidade` +
 * `conta[]` completas, proxies em número igual.
 */
export function parseLoteInput(raw: unknown, versoes: readonly string[] = []): { value: LoteInput } | { error: string } {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const agentId = field(body.agentId, 60);
  if (!agentId) return { error: "VPS não informada." };

  const perfil = field(body.perfil, 20) || "aleatorio";
  if (!PERFIS.has(perfil)) return { error: "Perfil de aparelho desconhecido." };

  const versaoIg = field(body.versaoIg, 30);
  if (!VERSAO_IG_RE.test(versaoIg)) return { error: "Escolha a versão do Instagram." };
  if (versoes.length > 0 && !versoes.includes(versaoIg)) return { error: `A VPS não tem o Instagram ${versaoIg} em /opt/scalemaster/apks.` };

  const pais = (field(body.pais, 10) || "BR").toUpperCase();
  if (!PAIS_RE.test(pais)) return { error: "País da proxy em duas letras (ex.: BR)." };

  const tipo = parseTipoProxy(body.tipo);
  const sufixoLido = parseSufixo(body.sufixo);
  if ("error" in sufixoLido) return sufixoLido;
  const sufixo = sufixoLido.value;
  // Com sufixo cada linha é uma credencial BASE (pode repetir): o dedupe vale para a credencial derivada.
  const proxies = parseProxies(body.proxies, { tipo, dedupe: !sufixo });
  if ("error" in proxies) return proxies;

  const codigosBrutos = typeof body.codigos === "string" ? body.codigos : Array.isArray(body.codigos) ? body.codigos.map((l) => (typeof l === "string" ? l : "")).join(String.fromCharCode(10)) : null;
  if (codigosBrutos !== null) {
    const linhas = codigosBrutos.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const quantidade = linhas.length;
    if (quantidade < LOTE_MIN) return { error: "Cole ao menos uma linha do hstock (link | código)." };
    if (quantidade > LOTE_MAX) return { error: `No máximo ${LOTE_MAX} contas por envio (${quantidade} linhas).` };
    if (sufixo && proxies.value.length === 0) return { error: "Cole a credencial base da proxy (host:porta:usuário:senha ou usuário:senha@host:porta)." };
    if (!sufixo && proxies.value.length < quantidade) {
      return { error: `${proxies.value.length} proxies para ${quantidade} contas: cole uma proxy por conta (ou use o sufixo de sessão).` };
    }
    const contas: VpsContaDados[] = [];
    const vistos = new Set<string>();
    for (const [i, linha] of linhas.entries()) {
      const lida = parseLinhaPortal(linha);
      if (!lida) return { error: `Linha ${i + 1} dos códigos fora do formato "link | código".` };
      const chave = `${lida.link}|${lida.codigo}`;
      if (vistos.has(chave)) return { error: `O código da linha ${i + 1} aparece mais de uma vez.` };
      vistos.add(chave);
      contas.push({ provedorEmail: "portal", email: lida.link, senhaEmail: lida.codigo, imapHost: "", imapPorta: 0, senhaIg: "", nome: "", usuario: "", nascimento: "" });
    }
    if (sufixo) {
      // Sessão fixa: uma sessão exclusiva por conta (as do "Testar todas" primeiro) sobre as bases em rodízio, e
      // reservas para cobrir as que morrerem no teste da importação.
      const sessoes = sessoesDoLote(quantidade + reservasDeSessao(quantidade), body.sessoes);
      const candidatas = sessoes.map((sessao, i) => derivarProxy(proxies.value[i % proxies.value.length], sufixo, sessao));
      return { value: { agentId, quantidade, proxies: candidatas.slice(0, quantidade), proxiesTodas: candidatas, perfil: perfil as DevicePerfil, versaoIg, pais, contas, gerarPessoa: true, avisos: [], tipo, sufixo, posCriacao: parsePosCriacao(body) } };
    }
    const usadas = proxies.value.slice(0, quantidade);
    // Avisos só das linhas que entram no lote.
    const avisos = parseProxies(usadas.map((p) => p.url)) as { avisos?: string[] };
    return { value: { agentId, quantidade, proxies: usadas, proxiesTodas: proxies.value, perfil: perfil as DevicePerfil, versaoIg, pais, contas, gerarPessoa: true, avisos: avisos.avisos ?? [], tipo, sufixo, posCriacao: parsePosCriacao(body) } };
  }

  const quantidade = typeof body.quantidade === "number" ? body.quantidade : Number(field(body.quantidade, 3));
  if (!Number.isInteger(quantidade) || quantidade < LOTE_MIN || quantidade > LOTE_MAX) {
    return { error: `Quantidade de ${LOTE_MIN} a ${LOTE_MAX} contas por envio.` };
  }
  if (proxies.value.length !== quantidade) {
    return { error: `São ${quantidade} conta(s) e ${proxies.value.length} proxy(s): uma proxy por conta.` };
  }

  const linhas = Array.isArray(body.conta) ? body.conta : [];
  if (linhas.length !== quantidade) return { error: `Preencha as ${quantidade} conta(s) do lote.` };
  const contas: VpsContaDados[] = [];
  const emails = new Set<string>();
  for (const [i, linha] of linhas.entries()) {
    const c = parseConta(linha, i + 1);
    if ("error" in c) return c;
    // No portal o link é o mesmo em todas: o que não pode repetir é o código de resgate.
    const chave = c.value.provedorEmail === "portal" ? `${c.value.email}|${c.value.senhaEmail}` : c.value.email;
    if (emails.has(chave)) {
      return { error: c.value.provedorEmail === "portal" ? `O código de resgate da conta ${i + 1} aparece em mais de uma conta.` : `O e-mail ${c.value.email} aparece em mais de uma conta.` };
    }
    emails.add(chave);
    contas.push(c.value);
  }

  return { value: { agentId, quantidade, proxies: proxies.value, proxiesTodas: proxies.value, perfil: perfil as DevicePerfil, versaoIg, pais, contas, gerarPessoa: false, avisos: proxies.avisos, tipo, sufixo: "", posCriacao: parsePosCriacao(body) } };
}

/**
 * Campos de pós-criação do lote (06/12): aplicados depois do perfil, antes do
 * aquecimento. Vazios = não rodam; o que precisa de outro campo e o acha vazio
 * falha nomeando o campo (camposPosFaltando).
 */
export interface PosCriacao {
  bio: string;
  legendaSticker: string;
  legendaDestaque: string;
  linkStory: string;
}

const POS_VAZIO: PosCriacao = { bio: "", legendaSticker: "", legendaDestaque: "", linkStory: "" };

export function parsePosCriacao(body: Record<string, unknown>): PosCriacao {
  return {
    bio: field(body.bio, 150),
    legendaSticker: field(body.legendaSticker, 100),
    legendaDestaque: field(body.legendaDestaque, 40),
    linkStory: field(body.linkStory, 300),
  };
}

/**
 * Campos vazios que o fluxo ia consumir: legenda do sticker sem link do story
 * e legenda do destaque sem destaque — o agente loga cada nome antes de pular.
 */
export function camposPosFaltando(pos: PosCriacao): string[] {
  const faltando: string[] = [];
  if (!pos.linkStory && pos.legendaSticker) faltando.push("legenda do sticker (falta o link do story)");
  return faltando;
}

export const FOTOS_PERFIL_MIN = 2;

/**
 * Valida as fotos marcadas no "Enviar lote": caminhos de midias/perfil/, sem
 * repetir, pelo menos FOTOS_PERFIL_MIN. `existentes` = o que está na pasta
 * (servidor); null = não confere a existência (navegador antes de ler a pasta).
 */
export function parseFotosPerfil(raw: unknown, existentes: ReadonlyArray<string> | null): { value: string[] } | { error: string } {
  const lista = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string" && p.length > 0 && p.length <= 200) : [];
  const unicas = [...new Set(lista)];
  if (unicas.some((p) => !p.startsWith("perfil/") || p.includes("..") || p.includes("\\"))) return { error: "As fotos de perfil têm que ser da pasta Foto Perfil." };
  if (existentes) {
    const faltando = unicas.find((p) => !existentes.includes(p));
    if (faltando) return { error: `A foto "${faltando.slice("perfil/".length)}" não está mais na pasta Foto Perfil.` };
  }
  if (unicas.length < FOTOS_PERFIL_MIN) return { error: `Marque no mínimo ${FOTOS_PERFIL_MIN} fotos de perfil (pasta Foto Perfil).` };
  return { value: unicas };
}
