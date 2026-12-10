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

/**
 * A URL é uma tela de login da Meta? facebook.com/login(.php), m.facebook.com/login,
 * business.facebook.com/business/loginpage (o painel de devs manda para lá desde 12/2026).
 * @param {string} url
 */
export function paginaDeLoginMeta(url) {
  try {
    const u = new URL(url);
    return /(^|\.)facebook\.com$/i.test(u.hostname) && /\/login(page)?(\b|\/|\.php|$)/i.test(u.pathname);
  } catch {
    return false;
  }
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

/** Máscara boba do código para o log (6+ letras/dígitos viram SU****AY). */
export function mascararCodigo(codigo) {
  const c = String(codigo ?? "");
  if (c.length <= 4) return c ? "***" : "";
  return `${c.slice(0, 2)}${"*".repeat(Math.max(1, c.length - 4))}${c.slice(-2)}`;
}

/**
 * Tarefa `meta_convite`: pelo navegador do operador (perfil persistente próprio
 * do OTP), abre o painel da Meta (developers.facebook.com), vai no app `appId`,
 * procura o cartão de testadores e adiciona o `@` da conta como testador; tira
 * um screenshot da página de confirmação. Timeout 120 s. Devolve
 * { resultado: string, print: string | null }. Falha com `OTP_LAYOUT` quando a
 * página não é a esperada (operador deslogou, mudou layout) — o chamador para
 * o job e pede ajuda ao dono. Sem Playwright = SEM_NAVEGADOR (fallback: o card
 * pede o convite manual).
 * @param {{ appId: string, usuario: string, timeoutMs?: number, log?: (m: string) => void }} params
 */
export function convidarTestador(params = {}) {
  const log = params.log ?? (() => {});
  const appId = String(params.appId ?? "");
  const usuario = String(params.usuario ?? "").replace(/^@/, "");
  const timeoutMs = params.timeoutMs ?? 120_000;
  if (!chromium) {
    log("meta_convite: Playwright não instalado — pede manual");
    throw new Error("SEM_NAVEGADOR");
  }
  return comMutex(() =>
    comNavegador({ log }, async (contexto) => {
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      const url = `https://developers.facebook.com/apps/${encodeURIComponent(appId)}/roles/roles/`;
      log(`meta_convite: abrindo ${url}`);
      try {
        await pagina.goto(url, { waitUntil: "domcontentloaded", timeout: Math.min(30_000, timeoutMs) });
      } catch (e) {
        throw new Error(`OTP_LAYOUT: Meta recusou a página (${String(e?.message ?? e).slice(0, 80)})`);
      }
      // Print de qualquer saída (sucesso ou falha): sem ele a falha fica cega.
      const prints = path.join(PASTA, "prints");
      mkdirSync(prints, { recursive: true });
      const fotografar = async (tag) => {
        const arq = path.join(prints, `meta-convite-${tag}-${Date.now()}.png`);
        await pagina.screenshot({ path: arq, fullPage: false }).catch(() => {});
        return existsSync(arq) ? arq : null;
      };
      // Login do operador: a Meta manda para facebook.com/login… ou business.facebook.com/business/loginpage (10/12).
      if (paginaDeLoginMeta(pagina.url())) {
        const print = await fotografar("deslogado");
        throw new Error(`OTP_DESLOGADO: o painel da Meta pediu login no navegador do operador (${new URL(pagina.url()).hostname}); print ${print ?? "-"}`);
      }
      // Botão "Adicionar testadores"; layout real varia (en/pt, grafia). Quem mantém a tarefa aqui, ajusta.
      // decisão (10/12): waitFor de verdade — isVisible({ timeout }) não espera, falhava em 1 s.
      const botao = pagina.getByRole("button", { name: /adicionar testador|add testers?/i }).first();
      if (!(await botao.waitFor({ state: "visible", timeout: Math.min(20_000, timeoutMs) }).then(() => true, () => false))) {
        if (paginaDeLoginMeta(pagina.url())) throw new Error(`OTP_DESLOGADO: o painel da Meta pediu login no navegador do operador; print ${(await fotografar("deslogado")) ?? "-"}`);
        throw new Error(`OTP_LAYOUT: página do app não trouxe o botão de adicionar testadores (${pagina.url().slice(0, 120)}); print ${(await fotografar("layout")) ?? "-"}`);
      }
      await botao.click();
      const campo = pagina.locator("input[type=text], textarea").first();
      await campo.fill(usuario);
      await pagina.keyboard.press("Enter");
      await esperar(2000);
      const confirmar = pagina.getByRole("button", { name: /enviar|send|confirm|convidar|invite/i }).first();
      if (await confirmar.isVisible({ timeout: 5000 }).catch(() => false)) await confirmar.click();
      await esperar(2000);
      // Print no PASTA/prints (sempre: o chamador grava o caminho no andamento).
      const arquivo = await fotografar("ok");
      log(`meta_convite: @${usuario} enviado no app ${appId}; print em ${arquivo ?? "-"}`);
      return { resultado: `@${usuario} convidado no app ${appId}`, print: arquivo };
    })
  );
}
