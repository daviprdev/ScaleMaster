import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { esperar } from "./processo.mjs";

/**
 * OTP do Instagram por navegador (Playwright headless, única dependência de
 * Playwright do projeto — decisão 06/12: o caminho das contas é redroid; o
 * navegador existe só para o portal de OTP).
 *
 * Tarefas:
 *   resgatar — abre o link do portal, digita o código de resgate, devolve o endereço
 *   otp      — lê o código do Instagram na caixa aberta
 *
 * Mutex global: um navegador de cada vez (RAM e portal). Perfil persistente
 * próprio (OTP_PERFIL), proxy fixa própria (config.otpProxy) — nunca a proxy de
 * uma conta. Erros nomeados: OTP_DESLOGADO (sessão do portal acabou) e
 * OTP_LAYOUT (tela diferente do esperado). Fallback manual: sem navegador
 * ou com esses erros, o fluxo pergunta o código na aba (como hoje).
 *
 * Estado de sessão: /opt/scalemaster/otp/sessao.json ({ email, expiraEm }).
 * Sem Playwright instalado (import falhou) tudo vira null: chamador cai no manual.
 */

const PASTA = process.env.SCALEMASTER_OTP_DIR || "/opt/scalemaster/otp";
const ARQ_SESSAO = path.join(PASTA, "sessao.json");
export const OTP_DESLOGADO = "OTP_DESLOGADO: a sessão do portal acabou, resgate de novo";
export const OTP_LAYOUT = "OTP_LAYOUT: a tela do portal não é a esperada";
export const SESSAO_MS = 20 * 60_000;

// O import falha onde não há Playwright: a chamada vira fallback manual.
let chromium = null;
try {
  ({ chromium } = await import("playwright"));
} catch {
  chromium = null;
}

/** Mutex global: um navegador de cada vez. */
let cadeia = Promise.resolve();
function comMutex(trabalho) {
  const vez = cadeia.then(trabalho, trabalho);
  cadeia = vez.catch(() => {});
  return vez;
}

function lerSessao() {
  try {
    const s = JSON.parse(readFileSync(ARQ_SESSAO, "utf8"));
    if (s && Date.parse(s.expiraEm) > Date.now() && typeof s.email === "string") return s;
  } catch {}
  return null;
}

function gravarSessao(sessao) {
  mkdirSync(PASTA, { recursive: true });
  writeFileSync(ARQ_SESSAO, JSON.stringify(sessao, null, 2), { mode: 0o600 });
}

function apagarSessao() {
  try {
    if (existsSync(ARQ_SESSAO)) writeFileSync(ARQ_SESSAO, "{}", { mode: 0o600 });
  } catch {}
}

export function sessaoViva() {
  return lerSessao();
}

/** Playwright disponível nesta máquina? */
export function disponivel() {
  return chromium !== null;
}

async function comNavegador({ proxyUrl, log }, trabalho) {
  if (!chromium) throw new Error("Playwright não instalado nesta máquina");
  const perfil = path.join(PASTA, "perfil");
  mkdirSync(perfil, { recursive: true });
  const contexto = await chromium.launchPersistentContext(perfil, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });
  try {
    return await trabalho(contexto);
  } finally {
    await contexto.close().catch(() => {});
  }
}

/** Seletor da caixa do endereço na página do portal; null = tela desconhecida. */
const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;

async function acharEmail(pagina) {
  const corpo = await pagina.locator("body").innerText({ timeout: 10_000 }).catch(() => null);
  if (!corpo) return null;
  const m = EMAIL_RE.exec(corpo);
  return m ? m[0] : null;
}

async function acharCodigo(pagina, { desde = 0 } = {}) {
  // O OTP do Instagram: 6 dígitos no corpo da mensagem (assunto "<n> is your Instagram code").
  const corpo = await pagina.locator("body").innerText({ timeout: 10_000 }).catch(() => null);
  if (!corpo) return null;
  const m = /\b(\d{6})\b/.exec(corpo);
  return m ? m[1] : null;
}

/**
 * Tarefa `resgatar`: abre o link do portal, cola o código de resgate e guarda
 * { email, expiraEm } na sessão. Devolve o endereço. Lança OTP_DESLOGADO (código
 * recusado) ou OTP_LAYOUT (página sem o form esperado).
 * @param {{ link: string, codigo: string, proxyUrl?: string, log?: (m: string) => void }} params
 */
export function resgatar(params) {
  return comMutex(() =>
    comNavegador(params, async (contexto) => {
      const log = params.log ?? (() => {});
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      await pagina.goto(params.link, { waitUntil: "domcontentloaded", timeout: 30_000 });
      // Form de resgate: um input de texto e um botão de submit. Sem ele = OTP_LAYOUT.
      const campo = pagina.locator("input[type=text], input[type=password], input:not([type])").first();
      if (!(await campo.isVisible({ timeout: 10_000 }).catch(() => false))) {
        // Sessão anterior ainda viva na página? Vale: devolve o e-mail dela.
        const email = await acharEmail(pagina);
        if (email) {
          gravarSessao({ email, expiraEm: new Date(Date.now() + SESSAO_MS).toISOString() });
          return email;
        }
        throw new Error(OTP_LAYOUT);
      }
      await campo.fill(params.codigo);
      await pagina.keyboard.press("Enter");
      await esperar(3000);
      const email = await acharEmail(pagina);
      if (!email) {
        const corpo = await pagina.locator("body").innerText().catch(() => "");
        if (/invalid|expir|used|código/i.test(corpo)) throw new Error(OTP_DESLOGADO);
        throw new Error(OTP_LAYOUT);
      }
      gravarSessao({ email, expiraEm: new Date(Date.now() + SESSAO_MS).toISOString() });
      log(`otp: resgatado, endereço ${email}`);
      return email;
    })
  );
}

/**
 * Tarefa `otp`: lê o código do Instagram na caixa aberta (sessão viva).
 * Devolve o código ou null (nada chegou no tempo). Sessão morta = OTP_DESLOGADO.
 * @param {{ proxyUrl?: string, desde?: number, timeoutMs?: number, log?: (m: string) => void }} params
 */
export function otp(params = {}) {
  return comMutex(async () => {
    const sessao = lerSessao();
    if (!sessao) throw new Error(OTP_DESLOGADO);
    const log = params.log ?? (() => {});
    const limite = Date.now() + (params.timeoutMs ?? 120_000);
    return comNavegador(params, async (contexto) => {
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      // A sessão vive no perfil persistente: recarrega a página do portal sem resgatar de novo.
      if (params.link) await pagina.goto(params.link, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
      while (Date.now() < limite) {
        const codigo = await acharCodigo(pagina, { desde: params.desde });
        if (codigo) {
          log(`otp: código lido no navegador`);
          return codigo;
        }
        await pagina.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
        await esperar(5000);
      }
      return null;
    });
  });
}

/** Fecha a sessão gravada (usada quando o portal diz que ela acabou). */
export function encerrar() {
  apagarSessao();
}
