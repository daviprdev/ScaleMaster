import { sleep } from "./util.mjs";
import { randomInt } from "crypto";

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function digitar(page, locator, texto) {
  await locator.click({ clickCount: 3 });
  await locator.fill("");
  await locator.type(texto, { delay: 20 + Math.floor(Math.random() * 30) });
}

export async function digitarVerificado(page, locator, texto, log, label) {
  await digitar(page, locator, texto);
  const lido = await locator.inputValue().catch(() => "");
  if (lido === texto) return;
  log("digitar_retry", `${label}: "${lido.slice(0, 20)}" ≠ "${texto.slice(0, 20)}" — fill`);
  await locator.fill(texto);
  const lido2 = await locator.inputValue().catch(() => "");
  if (lido2 !== texto) {
    log("digitar_falha", `${label}: valor final "${lido2.slice(0, 20)}"`);
    throw new Error(`DIGITAR_FALHOU_${label.toUpperCase()}`);
  }
}

export async function clickText(page, padrao, { exato = false, timeout = 5000 } = {}) {
  try {
    let loc;
    if (padrao instanceof RegExp) {
      loc = page.getByRole("button", { name: padrao }).or(
        page.getByRole("link", { name: padrao }),
      ).or(page.locator(`text=${padrao.source}`));
    } else if (exato) {
      loc = page.getByRole("button", { name: padrao, exact: true }).or(
        page.getByRole("link", { name: padrao, exact: true }),
      );
    } else {
      loc = page.getByRole("button", { name: padrao }).or(
        page.getByRole("link", { name: padrao }),
      ).or(page.locator(`text=${padrao}`));
    }
    const el = loc.first();
    await el.waitFor({ state: "visible", timeout });
    await el.click({ timeout });
    return true;
  } catch {
    return false;
  }
}

export async function clickTextOrThrow(page, padrao, opcoes = {}) {
  if (!(await clickText(page, padrao, opcoes))) throw new Error(`Nada com o texto: ${padrao}`);
}

export async function waitText(page, padrao, timeoutMs = 20000) {
  const fonte = padrao instanceof RegExp ? padrao.source : escapar(String(padrao));
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    const bodyText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
    if (new RegExp(fonte, "i").test(bodyText)) return true;
    await sleep(400);
  }
  return false;
}

export async function clickNextButton(page) {
  const botoes = [
    /^(avan[cç]ar|next|continuar|continue|pr[oó]ximo|enviar|submit|cadastr|sign.?up|criar|create)/i,
    /^(ok|confirmar|confirm|done|conclu)/i,
  ];
  for (const rx of botoes) {
    if (await clickText(page, rx, { timeout: 2000 })) return true;
  }
  const submitBtn = page.locator('button[type="submit"]').first();
  if (await submitBtn.isVisible().catch(() => false)) {
    await submitBtn.click();
    return true;
  }
  return false;
}

export async function checkCaptcha(page) {
  return page.evaluate(() =>
    !!document.querySelector("iframe[src*='captcha']") ||
    !!document.querySelector("[data-testid='captcha']") ||
    !!document.querySelector("[id*='captcha']"),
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
  for (const texto of [
    /not now|agora não|pular|skip/i,
    /continue in.*app|continuar no.*app/i,
    /turn on.*notification|ativar.*notifica/i,
  ]) {
    try {
      const btn = page.getByRole("button", { name: texto }).first();
      if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await btn.click();
        await sleep(500);
      }
    } catch {}
  }
}

export async function dismissCookieConsent(page) {
  try {
    const declineBtn = page.locator("button").filter({
      hasText: /decline|recusar|reject|only.*essential|apenas.*essenciais/i,
    }).first();
    if (await declineBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await declineBtn.click();
      await sleep(1000);
      return;
    }
    const allowBtn = page.locator("button").filter({
      hasText: /allow.*essential|permitir.*essenciais|accept.*necessary/i,
    }).first();
    if (await allowBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await allowBtn.click();
      await sleep(1000);
    }
  } catch {}
}

export async function saveDebug(page, dir, name, log) {
  try {
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    log("debug_print", `${name}.png — ${page.url()}`);
  } catch (err) {
    log("debug_falha", `${name}: ${err.message.slice(0, 60)}`);
  }
}
