import { sleep } from "./util.mjs";

export async function abrirPortal(context, portalLink, codigoResgate, debugDir, log) {
  log("portal", "Abrindo portal de e-mail");
  const portalPage = await context.newPage();
  await portalPage.goto(portalLink, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2000);

  if (codigoResgate) {
    const codeInput = portalPage.locator(
      'input[type="text"], input[name*="code"], input[placeholder*="code"], input[placeholder*="redeem"]',
    ).first();
    try {
      await codeInput.waitFor({ state: "visible", timeout: 10000 });
      await codeInput.fill(codigoResgate);
      log("portal_codigo", "Código preenchido");
      await sleep(500);
      const sub = portalPage.locator('button[type="submit"], input[type="submit"]').first();
      if (await sub.isVisible().catch(() => false)) await sub.click();
      await sleep(2000);
    } catch {
      log("portal_codigo", "Input de código não encontrado — prosseguindo");
    }
  }

  const continueBtn = portalPage.locator("text=/Continue to Inbox/i").first();
  try {
    await continueBtn.click({ timeout: 10000 });
  } catch {
    throw new Error("PORTAL_SEM_CONTINUE_INBOX");
  }
  log("portal_inbox", "Continue to Inbox");
  await sleep(2000);

  const otpBtn = portalPage.locator("text=/Start OTP session/i").first();
  try {
    await otpBtn.click({ timeout: 10000 });
  } catch {
    throw new Error("PORTAL_SEM_START_OTP");
  }
  log("portal_otp_session", "Start OTP session");
  await sleep(2000);

  const email = await lerEmailDoPortal(portalPage, log);
  if (!email) throw new Error("PORTAL_SEM_EMAIL");
  log("portal_email", email.replace(/(.{3}).*@/, "$1***@"));

  return { portalPage, email };
}

async function lerEmailDoPortal(page, log) {
  const dl = Date.now() + 30000;
  while (Date.now() < dl) {
    const email = await page.evaluate(() => {
      const body = document.body?.innerText || "";
      const m = body.match(/YOUR EMAIL[:\s]*([^\s<]+@[^\s<]+)/i);
      return m ? m[1].trim() : null;
    }).catch(() => null);
    if (email) return email;
    await sleep(1000);
  }
  return null;
}

export async function lerOtpDoPortal(portalPage) {
  return portalPage.evaluate(() => {
    const body = document.body?.innerText || "";
    const m = body.match(/LATEST CODE \(OTP\)[:\s]*(\d{6,8})/i);
    return m ? m[1] : null;
  }).catch(() => null);
}
