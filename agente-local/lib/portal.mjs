/**
 * portal.mjs — Automação do portal Gmail por DOM (zero HTTP).
 *
 * Tudo acontece na segunda aba do mesmo contexto de browser,
 * compartilhando IP e fingerprint com a aba do Instagram.
 *
 * Seletores documentados em telas/portal.md (dump de 22/12/2026).
 */
import { log } from "../sync.mjs";

const PORTAL_URL_DEFAULT = "https://portalapi.shop/mail";
const CODE_REGEX = /^[A-Z0-9]{8}$/;
const EMAIL_REGEX = /[\w.+-]+@[\w-]+\.[\w.]+/;
const OTP_REGEX = /\b(\d{6})\b/;
const TYPING_MIN = 40;
const TYPING_MAX = 140;

function normalizar(codigo) {
  return String(codigo ?? "").trim().replace(/\s+/g, "").toUpperCase();
}

export function validarCodigo(codigo) {
  const norm = normalizar(codigo);
  if (!CODE_REGEX.test(norm)) return { ok: false, norm, erro: "PORTAL_CODIGO_INVALIDO" };
  return { ok: true, norm };
}

async function digitarLento(page, seletor, texto) {
  const el = await page.waitForSelector(seletor, { timeout: 10_000 });
  await el.click();
  for (const char of texto) {
    await page.keyboard.type(char, { delay: TYPING_MIN + Math.random() * (TYPING_MAX - TYPING_MIN) });
  }
}

/**
 * Abre o portal em nova aba do mesmo contexto.
 * @returns {Page} aba do portal
 */
export async function abrirPortal(context, portalUrl) {
  const url = portalUrl || process.env.AGENTE_PORTAL_URL || PORTAL_URL_DEFAULT;
  const aba = await context.newPage();
  await aba.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  log(`[portal] aba aberta: ${url}`);
  return aba;
}

/**
 * Digita o código no campo, clica "Continue to Inbox →", espera o endereço.
 * Marca portal_codigo_usado = true no instante do clique (caller faz).
 * @returns {{ email: string }} ou { aguardando: "gmail" } ou { erro }
 */
export async function iniciarSessao(aba, codigo) {
  const { ok, norm, erro } = validarCodigo(codigo);
  if (!ok) return { ok: false, erro };

  // telas/portal.md → Tela 1
  await digitarLento(aba, 'input[name="code"]', norm);
  log(`[portal] código digitado (${norm.slice(0, 2)}***)`);

  await aba.click('button.btn.btn-primary[type="submit"]');
  await aba.waitForLoadState("domcontentloaded", { timeout: 20_000 });
  log("[portal] submit feito, esperando inbox...");

  // telas/portal.md → Tela 2
  const email = await lerGmail(aba);
  if (!email) {
    return { ok: false, aguardando: "gmail" };
  }

  return { ok: true, email };
}

/**
 * Lê o endereço Gmail do portal (3 estratégias).
 * @returns {string|null}
 */
export async function lerGmail(aba, timeout = 30_000) {
  const inicio = Date.now();

  while (Date.now() - inicio < timeout) {
    // telas/portal.md → seletor 1: #email
    try {
      const el = await aba.$('#email');
      if (el) {
        const texto = await el.innerText();
        const match = texto.match(EMAIL_REGEX);
        if (match) {
          log(`[portal] gmail lido via #email: ${match[0]}`);
          return match[0];
        }
      }
    } catch { /* segue */ }

    // telas/portal.md → seletor 2: .addr
    try {
      const el = await aba.$('.addr');
      if (el) {
        const texto = await el.innerText();
        const match = texto.match(EMAIL_REGEX);
        if (match) {
          log(`[portal] gmail lido via .addr: ${match[0]}`);
          return match[0];
        }
      }
    } catch { /* segue */ }

    // telas/portal.md → seletor 3: regex no body
    try {
      const body = await aba.evaluate(() => document.body?.innerText ?? "");
      const match = body.match(EMAIL_REGEX);
      if (match && match[0].includes("@gmail.com")) {
        log(`[portal] gmail lido via regex: ${match[0]}`);
        return match[0];
      }
    } catch { /* segue */ }

    await sleep(2_000);
  }

  log("[portal] timeout esperando endereço gmail");
  return null;
}

/**
 * Espera o código de confirmação de 6 dígitos.
 * Recarrega a página a cada 5s, lê de #breeze-code ou regex.
 * @returns {string|null}
 */
export async function esperarCodigoConfirmacao(aba, timeout = 90_000) {
  const inicio = Date.now();
  let ultimoReload = 0;

  while (Date.now() - inicio < timeout) {
    // telas/portal.md → #breeze-code
    try {
      const el = await aba.$('#breeze-code');
      if (el) {
        const texto = await el.innerText();
        const match = texto.match(OTP_REGEX);
        if (match) {
          log(`[portal] código recebido via #breeze-code: ${match[1].slice(0, 2)}****`);
          return match[1];
        }
      }
    } catch { /* segue */ }

    // telas/portal.md → .breeze-code
    try {
      const el = await aba.$('.breeze-code');
      if (el) {
        const texto = await el.innerText();
        const match = texto.match(OTP_REGEX);
        if (match) {
          log(`[portal] código recebido via .breeze-code: ${match[1].slice(0, 2)}****`);
          return match[1];
        }
      }
    } catch { /* segue */ }

    // fallback: regex no body inteiro
    try {
      const body = await aba.evaluate(() => document.body?.innerText ?? "");
      const match = body.match(OTP_REGEX);
      if (match) {
        log(`[portal] código recebido via regex: ${match[1].slice(0, 2)}****`);
        return match[1];
      }
    } catch { /* segue */ }

    // reload a cada 5s
    if (Date.now() - ultimoReload > 5_000) {
      try {
        await aba.reload({ waitUntil: "domcontentloaded", timeout: 10_000 });
      } catch { /* segue */ }
      ultimoReload = Date.now();
    }

    await sleep(2_000);
  }

  log("[portal] timeout esperando código de confirmação");
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
