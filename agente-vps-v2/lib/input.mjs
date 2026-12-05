import { writeFile } from "fs/promises";
import { join } from "path";
import { sleep, randomDelay } from "./util.mjs";

export async function digitarVerificado(page, el, texto, log, label) {
  await el.fill("");
  await sleep(100);
  await el.type(texto, { delay: 30 + Math.floor(Math.random() * 40) });
  const lido = await el.inputValue().catch(() => "");
  if (lido === texto) return;
  log("digitar_retry", `${label}: "${lido.slice(0, 20)}" ≠ "${texto.slice(0, 20)}" — refazendo`);
  await el.fill("");
  await sleep(100);
  await el.fill(texto);
  const lido2 = await el.inputValue().catch(() => "");
  if (lido2 !== texto) {
    log("digitar_falha", `${label}: valor final "${lido2.slice(0, 20)}"`);
    throw new Error(`DIGITAR_FALHOU_${label.toUpperCase()}`);
  }
}

export async function clickText(page, pattern, opts = {}) {
  const timeout = opts.timeout || 5000;
  try {
    const loc = typeof pattern === "string"
      ? page.locator(`text="${pattern}"`).first()
      : page.locator(`text=${pattern.source}`).first();
    await loc.click({ timeout });
    return true;
  } catch {
    return false;
  }
}

export async function clickNextButton(page) {
  const patterns = [
    /^(Avançar|Next|Continuar|Continue|Próximo|Enviar|Submit|Cadastr|Sign.?up|Criar|Create)/i,
    /^(OK|Confirmar|Confirm|Done|Conclu)/i,
  ];
  for (const rx of patterns) {
    const loc = page.locator(`button:visible, [role="button"]:visible`);
    const count = await loc.count();
    for (let i = 0; i < count; i++) {
      const el = loc.nth(i);
      const text = await el.textContent().catch(() => "");
      if (rx.test(text?.trim())) {
        await el.click();
        return text.trim().slice(0, 40);
      }
    }
  }
  const submit = page.locator('button[type="submit"]:visible').first();
  if (await submit.count() > 0) {
    await submit.click();
    return "(submit)";
  }
  return null;
}

export async function checkCaptcha(page) {
  return page.evaluate(() =>
    !!document.querySelector("iframe[src*='captcha']") ||
    !!document.querySelector("[data-testid='captcha']") ||
    !!document.querySelector("[id*='captcha']")
  );
}

export async function checkPageError(page) {
  return page.evaluate(() => {
    const t = document.body?.innerText || "";
    if (/username.*(?:isn.t available|já.*uso|taken|not available|indisponível)/i.test(t)) return "USERNAME_TAKEN";
    if (/(?:isn.t available|já.*uso|taken|not available|indisponível).*username/i.test(t)) return "USERNAME_TAKEN";
    if (/password.*(?:too easy|fraca|weak|short|simples|fácil)/i.test(t)) return "PASSWORD_WEAK";
    if (/(?:too easy|fraca|weak|short|simples|fácil).*password/i.test(t)) return "PASSWORD_WEAK";
    if (/email.*(?:already|já.*uso|em uso|taken|registered|cadastrad)/i.test(t)) return "EMAIL_EM_USO";
    if (/(?:already|já.*uso|em uso|taken|registered|cadastrad).*email/i.test(t)) return "EMAIL_EM_USO";
    return null;
  });
}

export async function dismissInterstitials(page) {
  const patterns = [
    /^(Agora não|Not now|Não, obrigado|No thanks|Pular|Skip|Talvez depois|Maybe later)/i,
  ];
  for (const rx of patterns) {
    try {
      const loc = page.locator(`button:visible, [role="button"]:visible`);
      const count = await loc.count();
      for (let i = 0; i < count; i++) {
        const el = loc.nth(i);
        const text = await el.textContent().catch(() => "");
        if (rx.test(text?.trim())) {
          await el.click();
          await sleep(500);
        }
      }
    } catch {}
  }
}

export async function dismissCookieConsent(page) {
  try {
    const btns = [
      page.locator('button:has-text("Allow all")').first(),
      page.locator('button:has-text("Allow essential")').first(),
      page.locator('button:has-text("Permitir todos")').first(),
      page.locator('button:has-text("Aceitar")').first(),
      page.locator('button:has-text("Decline")').first(),
    ];
    for (const btn of btns) {
      if (await btn.isVisible().catch(() => false)) {
        await btn.click({ timeout: 2000 });
        break;
      }
    }
  } catch {}
}

export async function waitText(page, pattern, timeoutMs) {
  const dl = Date.now() + timeoutMs;
  while (Date.now() < dl) {
    const text = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
    if (pattern.test(text)) return true;
    await sleep(500);
  }
  return false;
}

export async function saveDebug(page, dir, name, log) {
  try {
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
    log("debug_print", `${name}.png`);
  } catch (err) {
    log("debug_falha", `${name}: ${err.message?.slice(0, 60)}`);
  }
}
