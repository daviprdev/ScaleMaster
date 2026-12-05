/**
 * criar-conta.mjs — criação de conta Instagram pelo browser Patchright.
 *
 * Etapas: email (portal), nome, usuário (retry 5x), senha, nascimento, código OTP.
 * Após criar: foto de perfil, bio, conta profissional (Criador), aquecimento.
 */
import { readFile, readdir, writeFile, mkdir } from "fs/promises";
import { join, resolve } from "path";
import {
  digitarVerificado, clickText, clickNextButton, checkCaptcha,
  checkPageError, dismissInterstitials, dismissCookieConsent, saveDebug,
  waitText,
} from "../lib/input.mjs";
import {
  randomName, randomUsername, randomPassword, randomBirthday,
  sleep, randomDelay, maskEmail,
} from "../lib/util.mjs";
import { abrirPortal, lerOtpDoPortal } from "../lib/email.mjs";
import { gerarSecret } from "../lib/totp.mjs";

const NAV_TIMEOUT = 60000;
const D_MICRO = [80, 200];
const D_SMALL = [200, 500];
const D_MED = [500, 1200];
const D_NAV = [800, 1500];
const USADOS_PATH = join(resolve("."), "midias", "usados.json");

let _usados = null;

async function loadUsados() {
  if (_usados) return _usados;
  try {
    _usados = new Set(JSON.parse(await readFile(USADOS_PATH, "utf-8")));
  } catch {
    _usados = new Set();
  }
  return _usados;
}

async function saveUsados() {
  if (!_usados) return;
  await mkdir(join(resolve("."), "midias"), { recursive: true });
  await writeFile(USADOS_PATH, JSON.stringify([..._usados], null, 2));
}

async function pickMedia(dir, requireDimension) {
  if (!dir) return null;
  const usados = await loadUsados();
  let files;
  try {
    files = (await readdir(dir)).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
  } catch { return null; }
  for (const f of files) {
    const full = join(dir, f);
    if (usados.has(full)) continue;
    usados.add(full);
    await saveUsados();
    return full;
  }
  return null;
}

async function findBirthdaySelects(page) {
  const monthSel = 'select[title*="Month"], select[title*="Mês"], select[aria-label*="Month"], select[aria-label*="Mês"], select[name="month"]';
  const daySel = 'select[title*="Day"], select[title*="Dia"], select[aria-label*="Day"], select[aria-label*="Dia"], select[name="day"]';
  const yearSel = 'select[title*="Year"], select[title*="Ano"], select[aria-label*="Year"], select[aria-label*="Ano"], select[name="year"]';

  const month = page.locator(monthSel).first();
  const day = page.locator(daySel).first();
  const year = page.locator(yearSel).first();

  if (
    await month.isVisible().catch(() => false) &&
    await day.isVisible().catch(() => false) &&
    await year.isVisible().catch(() => false)
  ) {
    return { month, day, year };
  }

  const allSelects = page.locator("select");
  const count = await allSelects.count();
  const visible = [];
  for (let i = 0; i < count; i++) {
    if (await allSelects.nth(i).isVisible().catch(() => false)) {
      visible.push(allSelects.nth(i));
    }
  }
  if (visible.length >= 3) return { month: visible[0], day: visible[1], year: visible[2] };
  return null;
}

export async function criarConta({ context, page, input, debugDir, log, mediaDirs }) {
  const { portalLink, codigoResgate, bio } = input;
  let telaNum = 0;
  let portalPage = null;
  let portalEmail = null;

  const { nome, sobrenome, full } = randomName();
  let currentUsername = randomUsername(nome, sobrenome);
  let currentPassword = randomPassword();
  const birthday = randomBirthday();
  const totpSecret = gerarSecret();

  // ── 1. Aquecimento: scroll no feed ───────────────────────────
  log("aquecimento", "Scrollando feed");
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await dismissCookieConsent(page);
  const scrollEnd = Date.now() + 3000 + Math.random() * 2000;
  while (Date.now() < scrollEnd) {
    await page.evaluate(() => window.scrollBy(0, 300 + Math.random() * 400));
    await sleep(400 + Math.random() * 400);
  }

  // ── 2. Formulário de signup ──────────────────────────────────
  log("signup", "Abrindo formulário");
  await page.goto("https://www.instagram.com/accounts/emailsignup/", {
    waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
  });
  await dismissCookieConsent(page);

  try {
    await page.locator(
      'input[name="password"], input[type="password"], input[name="email"], input[name="emailOrPhone"], input[name="fullName"]',
    ).first().waitFor({ state: "visible", timeout: 30000 });
  } catch {
    await saveDebug(page, debugDir, "signup-sem-input", log);
    throw new Error("SIGNUP_SEM_FORMULARIO");
  }

  await saveDebug(page, debugDir, `tela-${telaNum}`, log);

  // ── 3. Detectar tipo de formulário ───────────────────────────
  const isClassic = await page.locator('input[name="fullName"]').isVisible().catch(() => false);

  let finalUsername;

  if (isClassic) {
    // ───── 3a. Clássico — uma tela ─────────────────────────────
    log("signup_tipo", "Formulário clássico");

    const passEl = page.locator('input[name="password"]');
    if (await passEl.isVisible().catch(() => false)) {
      await digitarVerificado(page, passEl, currentPassword, log, "password");
      await randomDelay(...D_MICRO);
    }

    const nameEl = page.locator('input[name="fullName"]');
    if (await nameEl.isVisible().catch(() => false)) {
      await digitarVerificado(page, nameEl, full, log, "fullname");
      await randomDelay(...D_MICRO);
    }

    const userEl = page.locator('input[name="username"]');
    if (await userEl.isVisible().catch(() => false)) {
      await digitarVerificado(page, userEl, currentUsername, log, "username");
      await randomDelay(...D_MICRO);
    }

    telaNum++;
    await saveDebug(page, debugDir, `tela-${telaNum}`, log);

    // Portal (depois de senha/nome/usuário)
    const portal = await abrirPortal(context, portalLink, codigoResgate, debugDir, log);
    portalPage = portal.portalPage;
    portalEmail = portal.email;
    await page.bringToFront();

    const emailEl = page.locator('input[name="emailOrPhone"]');
    if (await emailEl.isVisible().catch(() => false)) {
      await digitarVerificado(page, emailEl, portalEmail, log, "email");
      await randomDelay(...D_MICRO);
    }

    telaNum++;
    await saveDebug(page, debugDir, `tela-${telaNum}`, log);

    log("signup_submit", "Enviando");
    await clickNextButton(page);
    await sleep(2000);

    // Retry username/password
    for (let retry = 0; retry < 5; retry++) {
      telaNum++;
      await saveDebug(page, debugDir, `tela-${telaNum}`, log);
      const err = await checkPageError(page);
      if (!err) break;
      if (err === "USERNAME_TAKEN") {
        const { nome: n2, sobrenome: s2 } = randomName();
        currentUsername = randomUsername(n2, s2);
        log("username_retry", `${retry + 1}/5 → ${currentUsername}`);
        await digitarVerificado(page, userEl, currentUsername, log, "username");
        await clickNextButton(page);
        await sleep(2000);
      } else if (err === "PASSWORD_WEAK") {
        currentPassword = randomPassword();
        log("senha_retry", "fraca — regenerando");
        await digitarVerificado(page, passEl, currentPassword, log, "password");
        await clickNextButton(page);
        await sleep(2000);
      } else if (err === "EMAIL_EM_USO") {
        throw new Error("EMAIL_EM_USO");
      } else break;
    }

    // Birthday
    await sleep(1500);
    telaNum++;
    await saveDebug(page, debugDir, `tela-${telaNum}`, log);
    const bdSelects = await findBirthdaySelects(page);
    if (bdSelects) {
      log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
      await bdSelects.month.selectOption(String(birthday.month));
      await sleep(200);
      await bdSelects.day.selectOption(String(birthday.day));
      await sleep(200);
      await bdSelects.year.selectOption(String(birthday.year));
      await randomDelay(...D_SMALL);
      await clickNextButton(page);
      await sleep(2000);
    }

    finalUsername = currentUsername;

  } else {
    // ───── 3b. Multi-etapas (Conta Meta) ────────────────────────
    log("signup_tipo", "Multi-etapas");
    const filled = new Set();

    for (let screen = 0; screen < 20; screen++) {
      telaNum++;
      await saveDebug(page, debugDir, `tela-${telaNum}`, log);

      if (await checkCaptcha(page)) throw new Error("CAPTCHA");

      // Tela de OTP → fim do preenchimento
      const otpVisible = await page.locator(
        'input[name="confirmationCode"], input[name="email_confirmation_code"], input[name="code"]',
      ).first().isVisible().catch(() => false);
      if (otpVisible) break;

      // Birthday
      if (!filled.has("birthday")) {
        const bdSelects = await findBirthdaySelects(page);
        if (bdSelects) {
          log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
          await bdSelects.month.selectOption(String(birthday.month));
          await sleep(200);
          await bdSelects.day.selectOption(String(birthday.day));
          await sleep(200);
          await bdSelects.year.selectOption(String(birthday.year));
          filled.add("birthday");
          await randomDelay(...D_SMALL);
          await clickNextButton(page);
          await sleep(2000);
          continue;
        }
      }

      // Campos de texto
      const passVisible = await page.locator('input[name="password"], input[type="password"]').first().isVisible().catch(() => false);
      const nameVisible = await page.locator('input[name="fullName"]').isVisible().catch(() => false);
      const userVisible = await page.locator('input[name="username"]').isVisible().catch(() => false);
      const emailVisible = await page.locator('input[name="emailOrPhone"], input[name="email"], input[type="email"]').first().isVisible().catch(() => false);

      let didFill = false;

      if (passVisible && !filled.has("password")) {
        await digitarVerificado(page, page.locator('input[name="password"], input[type="password"]').first(), currentPassword, log, "password");
        filled.add("password");
        didFill = true;
        await randomDelay(...D_MICRO);
      }

      if (nameVisible && !filled.has("fullname")) {
        await digitarVerificado(page, page.locator('input[name="fullName"]'), full, log, "fullname");
        filled.add("fullname");
        didFill = true;
        await randomDelay(...D_MICRO);
      }

      if (userVisible && !filled.has("username")) {
        await digitarVerificado(page, page.locator('input[name="username"]'), currentUsername, log, "username");
        filled.add("username");
        didFill = true;
        await randomDelay(...D_MICRO);
      }

      if (emailVisible && !filled.has("email")) {
        if (!portalPage) {
          const portal = await abrirPortal(context, portalLink, codigoResgate, debugDir, log);
          portalPage = portal.portalPage;
          portalEmail = portal.email;
          await page.bringToFront();
        }
        await digitarVerificado(page, page.locator('input[name="emailOrPhone"], input[name="email"], input[type="email"]').first(), portalEmail, log, "email");
        filled.add("email");
        didFill = true;
        await randomDelay(...D_MICRO);
      }

      if (didFill || !passVisible && !nameVisible && !userVisible && !emailVisible) {
        await randomDelay(...D_SMALL);
        await clickNextButton(page);
        await sleep(2000);

        const err = await checkPageError(page);
        if (err === "USERNAME_TAKEN") {
          filled.delete("username");
          const { nome: n2, sobrenome: s2 } = randomName();
          currentUsername = randomUsername(n2, s2);
          log("username_retry", `em uso → ${currentUsername}`);
        } else if (err === "PASSWORD_WEAK") {
          filled.delete("password");
          currentPassword = randomPassword();
          log("senha_retry", "fraca — regenerando");
        } else if (err === "EMAIL_EM_USO") {
          throw new Error("EMAIL_EM_USO");
        }
      } else {
        if (!await clickNextButton(page)) break;
        await sleep(2000);
      }
    }

    finalUsername = currentUsername;
  }

  // ── 4. Captcha pré-OTP ───────────────────────────────────────
  if (await checkCaptcha(page)) {
    await saveDebug(page, debugDir, "captcha", log);
    throw new Error("CAPTCHA");
  }

  // ── 5. OTP ───────────────────────────────────────────────────
  log("otp_polling", "Aguardando OTP no portal");
  if (!portalPage) {
    const portal = await abrirPortal(context, portalLink, codigoResgate, debugDir, log);
    portalPage = portal.portalPage;
    portalEmail = portal.email;
  }
  await portalPage.bringToFront();

  let otpCode = null;
  const otpDeadline = Date.now() + 180000;
  while (Date.now() < otpDeadline) {
    otpCode = await lerOtpDoPortal(portalPage);
    if (otpCode) break;
    await sleep(1500);
  }
  if (!otpCode) {
    await saveDebug(portalPage, debugDir, "portal-otp-timeout", log);
    throw new Error("OTP_TIMEOUT");
  }
  log("otp_codigo", otpCode);

  await page.bringToFront();
  const otpInput = page.locator(
    'input[name="confirmationCode"], input[name="email_confirmation_code"], input[name="code"]',
  ).first();
  if (await otpInput.isVisible().catch(() => false)) {
    await digitarVerificado(page, otpInput, otpCode, log, "otp");
    await randomDelay(...D_SMALL);
    await clickNextButton(page);
    await sleep(2000);
  }
  telaNum++;
  await saveDebug(page, debugDir, `tela-${telaNum}`, log);

  if (await checkCaptcha(page)) {
    await saveDebug(page, debugDir, "captcha-pos-otp", log);
    throw new Error("CAPTCHA");
  }

  // ── 6. Intersticiais pós-criação ─────────────────────────────
  await dismissInterstitials(page);
  await sleep(1000);
  await dismissInterstitials(page);

  // ── 7. Ler @ real ────────────────────────────────────────────
  log("conta_criada", "Lendo @");
  await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(1500);
  await dismissInterstitials(page);
  telaNum++;
  await saveDebug(page, debugDir, `tela-${telaNum}`, log);

  const realUsername = await page.locator('input[name="username"]').inputValue().catch(() => "");
  finalUsername = realUsername || finalUsername;
  log("username", finalUsername);

  const realEmail = await page.locator('input[name="email"], input[type="email"]').first().inputValue().catch(() => "");
  log("email_conta", maskEmail(realEmail || portalEmail || ""));

  // ── 8. Foto de perfil ────────────────────────────────────────
  const perfilFile = await pickMedia(mediaDirs?.perfil, false);
  if (perfilFile) {
    const avatarInput = page.locator('input[type="file"][accept*="image"]').first();
    if (await avatarInput.count() > 0) {
      await avatarInput.setInputFiles(perfilFile);
      log("foto_upload", perfilFile);
      await randomDelay(...D_MED);
    }
  }

  // ── 9. Bio ───────────────────────────────────────────────────
  if (bio) {
    const bioField = page.locator('textarea[name="biography"], textarea[id*="bio"]').first();
    if (await bioField.isVisible().catch(() => false)) {
      await bioField.fill(bio);
      await randomDelay(...D_SMALL);
    }
  }
  await clickText(page, /^Salvar$|^Save$|^Submit$/i, { timeout: 3000 });
  await randomDelay(...D_MED);

  // ── 10. Conta profissional (Criador) ─────────────────────────
  log("profissional", "Trocando para conta de Criador");
  await page.goto("https://www.instagram.com/accounts/convert_to_professional_account/", {
    waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
  });
  await sleep(2000);
  await dismissInterstitials(page);
  await clickText(page, /^Criador$|^Creator$/i, { timeout: 5000 });
  await randomDelay(...D_SMALL);
  await clickText(page, /^Avançar$|^Next$/i, { timeout: 3000 });
  await randomDelay(...D_SMALL);
  await clickText(page, /Blog pessoal|Personal blog/i, { timeout: 3000 });
  await randomDelay(...D_MICRO);
  await clickText(page, /^Avançar$|^Next$/i, { timeout: 3000 });
  await randomDelay(...D_SMALL);
  await clickText(page, /^Concluir$|^Done$/i, { timeout: 3000 });
  await randomDelay(...D_MED);
  telaNum++;
  await saveDebug(page, debugDir, `tela-${telaNum}`, log);

  // ── 11. Aquecimento: feed + 2 perfis ─────────────────────────
  log("aquecimento_pos", "Feed + 2 perfis");
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(2000);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.scrollBy(0, 400 + Math.random() * 300));
    await sleep(800 + Math.random() * 600);
  }
  for (const perfil of ["instagram", "cristiano"]) {
    await page.goto(`https://www.instagram.com/${perfil}/`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await sleep(1500 + Math.random() * 1500);
    await page.evaluate(() => window.scrollBy(0, 500));
    await sleep(1000);
  }

  try { await portalPage.close(); } catch {}

  return {
    username: finalUsername,
    password: currentPassword,
    email: realEmail || portalEmail,
    totpSecret,
    birthday,
    nome: full,
  };
}
