/**
 * operador.mjs — navegador de identidade do operador (perfil persistente).
 *
 * Tarefas nomeadas: portal_resgatar, portal_otp, meta_convite.
 * Mutex global (uma tarefa por vez), timeout de 120 s na fila.
 * Erros: OPERADOR_DESLOGADO, OPERADOR_LAYOUT.
 */
import { mkdir, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { chromium } from "patchright";
import { sleep } from "./util.mjs";
import { saveDebug } from "./input.mjs";

const PERFIL_DIR = join(resolve("."), "perfis", "_operador");
const DEBUG_DIR = join(PERFIL_DIR, "debug");
const MUTEX_TIMEOUT_MS = 120_000;
const TASK_TIMEOUT_MS = 90_000;

let _context = null;
let _busy = false;
const _fila = [];

async function ensureContext(config, log) {
  if (_context) return _context;

  await mkdir(DEBUG_DIR, { recursive: true });

  const args = [
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (config.xvfbDisplay) args.push(`--display=${config.xvfbDisplay}`);

  _context = await chromium.launchPersistentContext(PERFIL_DIR, {
    headless: config.headless !== false,
    args,
    viewport: { width: 1280, height: 800 },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    ignoreHTTPSErrors: true,
  });

  log("operador", "Contexto do operador iniciado");
  return _context;
}

async function acquireMutex() {
  if (!_busy) {
    _busy = true;
    return;
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = _fila.indexOf(resolve);
      if (idx >= 0) _fila.splice(idx, 1);
      reject(new Error("OPERADOR_MUTEX_TIMEOUT"));
    }, MUTEX_TIMEOUT_MS);
    _fila.push(() => { clearTimeout(timer); resolve(); });
  });
  _busy = true;
}

function releaseMutex() {
  if (_fila.length > 0) {
    const next = _fila.shift();
    next();
  } else {
    _busy = false;
  }
}

async function verificarLogin(page, site, log) {
  const url = page.url();
  const hasLoginForm = await page.locator('input[name="email"], input[name="pass"], input[type="password"]').first().isVisible().catch(() => false);
  const hasLoginButton = await page.locator('button:has-text("Log In"), button:has-text("Entrar")').first().isVisible().catch(() => false);

  if (hasLoginForm || hasLoginButton) {
    await saveDebug(page, DEBUG_DIR, `operador-deslogado-${site}`, log);
    throw new Error("OPERADOR_DESLOGADO");
  }
}

async function verificarLayout(page, seletor, descricao, log) {
  try {
    await page.locator(seletor).first().waitFor({ state: "visible", timeout: 15000 });
  } catch {
    await saveDebug(page, DEBUG_DIR, `operador-layout-${descricao}`, log);
    const html = await page.content().catch(() => "");
    await writeFile(join(DEBUG_DIR, `operador-layout-${descricao}.html`), html).catch(() => {});
    throw new Error(`OPERADOR_LAYOUT: ${descricao} — seletor ${seletor} não encontrado`);
  }
}

/**
 * Executar tarefa nomeada no navegador do operador.
 * Cada tarefa abre aba, executa, e fecha a aba (inclusive em erro).
 */
export async function executarTarefa(nome, params, config, log) {
  await acquireMutex();
  let page = null;

  try {
    const ctx = await ensureContext(config, log);
    page = await ctx.newPage();
    log("operador_tarefa", `Iniciando: ${nome}`);

    const handler = TAREFAS[nome];
    if (!handler) throw new Error(`Tarefa desconhecida: ${nome}`);

    const resultado = await Promise.race([
      handler(page, params, config, log),
      sleep(TASK_TIMEOUT_MS).then(() => { throw new Error(`OPERADOR_TIMEOUT: ${nome}`); }),
    ]);

    await saveDebug(page, DEBUG_DIR, `${nome}-ok`, log);
    log("operador_ok", `${nome} concluído`);
    return { ok: true, ...resultado };

  } catch (err) {
    if (page) await saveDebug(page, DEBUG_DIR, `${nome}-erro`, log).catch(() => {});
    log("operador_erro", `${nome}: ${err.message?.slice(0, 100)}`);
    return { ok: false, error: err.message };

  } finally {
    if (page) {
      try { await page.close(); } catch {}
    }
    releaseMutex();
  }
}

// ━━ portal_resgatar: abrir portal, obter email ━━━━━━━━━━━━━━━
async function portal_resgatar(page, params, _config, log) {
  const { portalLink, codigoResgate } = params;

  await page.goto(portalLink, { waitUntil: "domcontentloaded", timeout: 30000 });
  await sleep(2000);

  if (codigoResgate) {
    const codeInput = page.locator('input[type="text"], input[name*="code"]').first();
    if (await codeInput.isVisible().catch(() => false)) {
      await codeInput.fill(codigoResgate);
      const sub = page.locator('button[type="submit"]').first();
      if (await sub.isVisible().catch(() => false)) await sub.click();
      await sleep(2000);
    }
  }

  await verificarLayout(page, 'text=/Continue to Inbox/i', "portal-inbox", log);
  await page.locator('text=/Continue to Inbox/i').first().click();
  await sleep(2000);

  await verificarLayout(page, 'text=/Start OTP session/i', "portal-otp-btn", log);
  await page.locator('text=/Start OTP session/i').first().click();
  await sleep(2000);

  const dl = Date.now() + 30000;
  let email = null;
  while (Date.now() < dl) {
    email = await page.evaluate(() => {
      const m = (document.body?.innerText || "").match(/YOUR EMAIL[:\s]*([^\s<]+@[^\s<]+)/i);
      return m ? m[1].trim() : null;
    }).catch(() => null);
    if (email) break;
    await sleep(1000);
  }

  if (!email) throw new Error("PORTAL_SEM_EMAIL");
  log("portal_email", email.replace(/(.{3}).*@/, "$1***@"));
  return { email };
}

// ━━ portal_otp: ler OTP do portal aberto ━━━━━━━━━━━━━━━━━━━━━
async function portal_otp(page, params, _config, log) {
  const { portalLink } = params;
  await page.goto(portalLink, { waitUntil: "domcontentloaded", timeout: 30000 });
  await sleep(2000);

  const dl = Date.now() + 60000;
  let otp = null;
  while (Date.now() < dl) {
    otp = await page.evaluate(() => {
      const m = (document.body?.innerText || "").match(/LATEST CODE \(OTP\)[:\s]*(\d{6,8})/i);
      return m ? m[1] : null;
    }).catch(() => null);
    if (otp) break;
    await sleep(1500);
  }

  if (!otp) throw new Error("PORTAL_OTP_TIMEOUT");
  log("portal_otp", otp);
  return { otp };
}

// ━━ meta_convite: adicionar @ como tester no painel de desenvolvedor ━━
async function meta_convite(page, params, _config, log) {
  const { username, appId } = params;
  if (!username) throw new Error("meta_convite: username obrigatório");

  await page.goto("https://developers.facebook.com/apps/", {
    waitUntil: "domcontentloaded", timeout: 30000,
  });
  await sleep(3000);

  await verificarLogin(page, "meta", log);

  if (appId) {
    await page.goto(`https://developers.facebook.com/apps/${appId}/roles/roles/`, {
      waitUntil: "domcontentloaded", timeout: 30000,
    });
  } else {
    await verificarLayout(page, 'a[href*="/apps/"]', "meta-apps-list", log);
    const appLink = page.locator('a[href*="/apps/"]').first();
    await appLink.click();
    await sleep(2000);

    const rolesLink = page.locator('a[href*="roles"]').first();
    if (await rolesLink.isVisible().catch(() => false)) {
      await rolesLink.click();
      await sleep(2000);
    }
  }
  await sleep(2000);
  await saveDebug(page, DEBUG_DIR, "meta-convite-roles", log);

  const addBtn = page.locator(
    'button:has-text("Add Testers"), button:has-text("Adicionar testadores"), button:has-text("Add People"), button:has-text("Adicionar pessoas")'
  ).first();
  await verificarLayout(page, 'button:has-text("Add"), button:has-text("Adicionar")', "meta-add-btn", log);
  await addBtn.click();
  await sleep(2000);

  const igInput = page.locator('input[placeholder*="Instagram"], input[placeholder*="username"], input[name*="user"]').first();
  if (await igInput.isVisible().catch(() => false)) {
    await igInput.fill(username);
    await sleep(1500);
  } else {
    const anyInput = page.locator('input[type="text"]').first();
    if (await anyInput.isVisible().catch(() => false)) {
      await anyInput.fill(username);
      await sleep(1500);
    }
  }

  const confirmBtn = page.locator(
    'button:has-text("Submit"), button:has-text("Enviar"), button:has-text("Confirm"), button:has-text("Confirmar"), button:has-text("Add")'
  ).first();
  if (await confirmBtn.isVisible().catch(() => false)) {
    await confirmBtn.click();
    await sleep(3000);
  }

  await saveDebug(page, DEBUG_DIR, "meta-convite-enviado", log);
  log("meta_convite_ok", `Convite enviado para @${username}`);
  return { invited: true, username };
}

const TAREFAS = {
  portal_resgatar,
  portal_otp,
  meta_convite,
};

export async function fecharOperador() {
  if (_context) {
    try { await _context.close(); } catch {}
    _context = null;
  }
}
