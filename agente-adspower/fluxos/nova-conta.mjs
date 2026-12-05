/**
 * Fluxo completo: criar conta no Instagram pelo AdsPower.
 *
 * Ordem: senha → nascimento → nome completo → usuário.
 * Email vem do portal automaticamente. OTP por polling 1.5s / 180s.
 */
import puppeteer from "puppeteer-core";
import { readdir, writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { abrirPerfil, fecharPerfil, apagarPerfil, atualizarRemark } from "../lib/api.mjs";
import {
  humanType, digitar, clickCenter, clickText, clickTextOrThrow, waitText,
  enableFocusEmulation, dismissCookieConsent, waitForSpa, safeType,
} from "../lib/input.mjs";
import {
  randomName, randomUsername, randomPassword, randomBirthday,
  sleep, randomDelay,
} from "../lib/util.mjs";

const NAV_TIMEOUT = 60_000;
const D_MICRO = [80, 200];
const D_SMALL = [200, 500];
const D_MED   = [500, 1200];
const D_NAV   = [800, 1500];

// ── helpers de formulário ──────────────────────────────────────

async function getVisibleInputs(page) {
  return page.evaluate(() => {
    const skip = new Set(["hidden", "submit", "checkbox", "radio", "file", "button", "image", "reset"]);
    return [...document.querySelectorAll("input")]
      .filter(i => !skip.has(i.type) && (i.offsetParent !== null || i.offsetHeight > 0))
      .map(i => ({
        name: i.name || "",
        type: i.type || "text",
        placeholder: i.placeholder || "",
        ariaLabel: i.getAttribute("aria-label") || "",
        id: i.id || "",
      }));
  });
}

function classifyInput(info) {
  const blob = [info.name, info.placeholder, info.ariaLabel, info.id].join(" ").toLowerCase();
  if (info.type === "password") return "password";
  if (/email|e-mail|celular|phone|telefone/.test(blob)) return "email";
  if (/full.?name|nome.?completo|your.?name|seu.?nome/.test(blob)) return "fullname";
  if (/first.?name|primeiro.?nome|nome/.test(blob) && !/user/.test(blob)) return "fullname";
  if (/user.?name|nome.?de.?usu/.test(blob)) return "username";
  return "unknown";
}

async function clickNextButton(page) {
  return page.evaluate(() => {
    const prio = [
      /^(avan[cç]ar|next|continuar|continue|pr[oó]ximo|enviar|submit|cadastr|sign.?up|criar|create)/i,
      /^(ok|confirmar|confirm|done|conclu)/i,
    ];
    const els = [...document.querySelectorAll("button, [role='button'], input[type='submit']")]
      .filter(e => (e.offsetParent !== null || e.offsetHeight > 0) && !e.disabled);
    for (const rx of prio) {
      const found = els.find(e => rx.test((e.textContent || e.value || "").trim()));
      if (found) { found.click(); return (found.textContent || found.value || "").trim().slice(0, 40); }
    }
    const submit = els.filter(e => e.type === "submit" || e.tagName === "BUTTON");
    if (submit.length) {
      submit.sort((a, b) => {
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        return (rb.width * rb.height) - (ra.width * ra.height);
      });
      submit[0].click();
      return `(btn: ${(submit[0].textContent || "").trim().slice(0, 40)})`;
    }
    return null;
  });
}

async function checkCaptcha(page) {
  return page.evaluate(() =>
    !!document.querySelector("iframe[src*='captcha']") ||
    !!document.querySelector("[data-testid='captcha']") ||
    !!document.querySelector("[id*='captcha']")
  );
}

async function checkPageError(page) {
  return page.evaluate(() => {
    const t = document.body?.innerText || "";
    if (/username.*(?:isn.t available|já.*uso|taken|not available|indisponível)/i.test(t)) return "USERNAME_TAKEN";
    if (/(?:isn.t available|já.*uso|taken|not available|indisponível).*username/i.test(t)) return "USERNAME_TAKEN";
    if (/password.*(?:too easy|fraca|weak|short|simples|fácil)/i.test(t)) return "PASSWORD_WEAK";
    if (/(?:too easy|fraca|weak|short|simples|fácil).*password/i.test(t)) return "PASSWORD_WEAK";
    return null;
  });
}

// ── detecção de selects de nascimento ──────────────────────────

async function findBirthdaySelects(page) {
  const monthSel = 'select[title*="Month"], select[title*="Mês"], select[title*="mês"], select[aria-label*="Month"], select[aria-label*="Mês"], select[aria-label*="mês"], select[name="month"]';
  const daySel = 'select[title*="Day"], select[title*="Dia"], select[title*="dia"], select[aria-label*="Day"], select[aria-label*="Dia"], select[aria-label*="dia"], select[name="day"]';
  const yearSel = 'select[title*="Year"], select[title*="Ano"], select[title*="ano"], select[aria-label*="Year"], select[aria-label*="Ano"], select[aria-label*="ano"], select[name="year"]';

  const month = await page.$(monthSel);
  const day = await page.$(daySel);
  const year = await page.$(yearSel);
  if (month && day && year) return { month, day, year };

  const allSelects = await page.$$("select");
  const visible = [];
  for (const sel of allSelects) {
    const isVis = await sel.evaluate(e => e.offsetParent !== null || e.offsetHeight > 0);
    if (isVis) visible.push(sel);
  }
  if (visible.length >= 3) return { month: visible[0], day: visible[1], year: visible[2] };
  return null;
}

// ── portal de email ───────────────────────────────────────────

async function portalSetup(portalPage, codigoResgate, log) {
  await sleep(2000);
  if (codigoResgate) {
    const codeInput = await portalPage.$('input[type="text"], input[name*="code"], input[placeholder*="code"], input[placeholder*="redeem"], input[placeholder*="Redeem"]');
    if (codeInput) {
      await digitar(portalPage, codeInput, codigoResgate);
      log("portal_codigo", "Código de resgate preenchido");
      await randomDelay(...D_SMALL);
      const submitBtn = await portalPage.$('button[type="submit"], input[type="submit"]');
      if (submitBtn) await submitBtn.click();
      await sleep(2000);
    }
  }
  if (await clickText(portalPage, /Continue to Inbox/i)) {
    log("portal_inbox", "Continue to Inbox");
    await sleep(2000);
  }
  if (await clickText(portalPage, /Start OTP session/i)) {
    log("portal_otp_session", "Start OTP session");
    await sleep(2000);
  }
}

async function portalLerEmail(portalPage) {
  return portalPage.evaluate(() => {
    const body = document.body?.innerText || "";
    const m = body.match(/YOUR EMAIL[:\s]*([^\s<]+@[^\s<]+)/i);
    return m ? m[1].trim() : null;
  });
}

async function portalLerOTP(portalPage) {
  return portalPage.evaluate(() => {
    const body = document.body?.innerText || "";
    const m = body.match(/LATEST CODE \(OTP\)[:\s]*(\d{4,8})/i);
    return m ? m[1] : null;
  });
}

// ── fluxo de preenchimento ────────────────────────────────────

function inputSelector(info) {
  if (info.id) return `input#${info.id}`;
  if (info.name) return `input[name="${info.name}"]`;
  if (info.type === "password") return 'input[type="password"]';
  if (info.ariaLabel) return `input[aria-label="${info.ariaLabel}"]`;
  return null;
}

async function fillClassic(page, { full, username, password, birthday, email, log }) {
  log("classic", "Preenchendo formulário clássico");

  const emailEl = await page.$('input[name="emailOrPhone"]');
  if (emailEl) {
    await digitar(page, emailEl, email);
    log("classic_email", email.slice(0, 25));
    await randomDelay(...D_MICRO);
  }

  const passEl = await page.$('input[name="password"]');
  if (passEl) {
    await digitar(page, passEl, password);
    log("classic_senha", "OK");
    await randomDelay(...D_MICRO);
  }

  const fullEl = await page.$('input[name="fullName"]');
  if (fullEl) {
    await digitar(page, fullEl, full);
    log("classic_nome", full);
    await randomDelay(...D_MICRO);
  }

  const userEl = await page.$('input[name="username"]');
  if (userEl) {
    await digitar(page, userEl, username);
    log("classic_usuario", username);
    await randomDelay(...D_MICRO);
  }

  log("signup_submit", "Enviando formulário");
  try { await clickCenter(page, 'button[type="submit"]'); } catch (err) { log("submit_falha", err.message); }
  await randomDelay(...D_MED);

  // Verificar erros de username/senha
  for (let retry = 0; retry < 5; retry++) {
    const err = await checkPageError(page);
    if (!err) break;
    if (err === "USERNAME_TAKEN") {
      const { nome, sobrenome } = randomName();
      const novoUser = randomUsername(nome, sobrenome);
      log("classic_username_retry", `${username} em uso → ${novoUser}`);
      if (userEl) await digitar(page, userEl, novoUser);
      await randomDelay(...D_MICRO);
      try { await clickCenter(page, 'button[type="submit"]'); } catch {}
      await randomDelay(...D_MED);
    } else if (err === "PASSWORD_WEAK") {
      const novaSenha = randomPassword();
      log("classic_senha_retry", "Senha fraca — regenerando");
      if (passEl) await digitar(page, passEl, novaSenha);
      await randomDelay(...D_MICRO);
      try { await clickCenter(page, 'button[type="submit"]'); } catch {}
      await randomDelay(...D_MED);
    } else break;
  }

  // Tela de nascimento
  await sleep(1500);
  const bdSelects = await findBirthdaySelects(page);
  if (bdSelects) {
    log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
    await bdSelects.month.select(String(birthday.month));
    await sleep(200);
    await bdSelects.day.select(String(birthday.day));
    await sleep(200);
    await bdSelects.year.select(String(birthday.year));
    await randomDelay(...D_SMALL);
    await clickNextButton(page);
    await randomDelay(...D_MED);
  }

  return username;
}

async function fillMetaAccount(page, { full, username, password, birthday, email, log }) {
  const filled = new Set();
  const skippedIds = new Set();
  let currentUsername = username;
  let currentPassword = password;
  let noNewCount = 0;

  for (let screen = 0; screen < 15; screen++) {
    let screenText;
    try {
      screenText = await page.evaluate(() => document.body.innerText.slice(0, 200));
    } catch {
      log("meta_frame", "Frame perdido — esperando 2s");
      await sleep(2000);
      try { screenText = await page.evaluate(() => document.body.innerText.slice(0, 200)); } catch { break; }
    }
    log("meta_tela", `[${screen}] ${screenText.slice(0, 100).replace(/\n/g, " ")}`);

    if (await checkCaptcha(page)) throw new Error("CAPTCHA");

    const otpField = await page.$('input[name="confirmationCode"], input[name="email_confirmation_code"], input[name="code"]');
    if (otpField) { log("meta_done", "Tela de OTP alcançada"); break; }

    // Tela de nascimento (selects)
    if (!filled.has("birthday")) {
      const bdSelects = await findBirthdaySelects(page);
      if (bdSelects) {
        log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
        await bdSelects.month.select(String(birthday.month));
        await sleep(200);
        await bdSelects.day.select(String(birthday.day));
        await sleep(200);
        await bdSelects.year.select(String(birthday.year));
        filled.add("birthday");
        noNewCount = 0;
        await randomDelay(...D_SMALL);
        await clickNextButton(page);
        await randomDelay(...D_MED);
        continue;
      }
    }

    const inputs = await getVisibleInputs(page);
    if (!inputs.length) {
      const btn = await clickNextButton(page);
      if (!btn) break;
      log("meta_avanco", `Sem inputs — clicou: ${btn}`);
      await sleep(2000);
      continue;
    }

    let didFill = false;
    for (const info of inputs) {
      const id = info.id || info.name || "";

      if (id && skippedIds.has(id)) {
        if (email && !filled.has("email")) {
          const sel = inputSelector(info);
          const el = sel ? await page.$(sel) : null;
          if (el) {
            log("meta_preencher", `email: ${email.slice(0, 25)} (${sel})`);
            await digitar(page, el, email);
            filled.add("email");
            didFill = true;
            await randomDelay(...D_MICRO);
          }
        }
        continue;
      }

      const kind = classifyInput(info);

      if (kind === "email" || (kind === "unknown" && skippedIds.size === 0)) {
        if (id) skippedIds.add(id);
        if (email && !filled.has("email")) {
          const sel = inputSelector(info);
          const el = sel ? await page.$(sel) : null;
          if (el) {
            log("meta_preencher", `email: ${email.slice(0, 25)} (${sel})`);
            await digitar(page, el, email);
            filled.add("email");
            didFill = true;
            await randomDelay(...D_MICRO);
          }
        } else {
          log("meta_skip", `email/phone — ${id || "sem id"}`);
        }
        continue;
      }

      let fillValue, label;
      if (kind === "password" && !filled.has("password")) {
        fillValue = currentPassword; label = "password";
      } else if (kind === "fullname" && !filled.has("fullname")) {
        fillValue = full; label = "fullname";
      } else if (kind === "username" && !filled.has("username")) {
        fillValue = currentUsername; label = "username";
      } else if (kind === "unknown") {
        if (!filled.has("fullname")) { fillValue = full; label = "fullname"; }
        else if (!filled.has("username")) { fillValue = currentUsername; label = "username"; }
        else continue;
      } else continue;

      if (!fillValue) continue;
      const sel = inputSelector(info);
      if (!sel) continue;
      const el = await page.$(sel);
      if (!el) continue;

      log("meta_preencher", `${label}: ${fillValue.slice(0, 25)} (${sel})`);
      await digitar(page, el, fillValue);
      filled.add(label);
      didFill = true;
      noNewCount = 0;
      await randomDelay(...D_MICRO);
    }

    if (didFill) {
      log("meta_submit", "Avançando");
      await randomDelay(...D_SMALL);
      const btn = await clickNextButton(page);
      log("meta_submit", btn || "(nenhum botão)");
      await sleep(2000);

      const err = await checkPageError(page);
      if (err === "USERNAME_TAKEN" && filled.has("username")) {
        filled.delete("username");
        const { nome, sobrenome } = randomName();
        currentUsername = randomUsername(nome, sobrenome);
        log("meta_username_retry", `em uso → ${currentUsername}`);
      } else if (err === "PASSWORD_WEAK" && filled.has("password")) {
        filled.delete("password");
        currentPassword = randomPassword();
        log("meta_senha_retry", "fraca — regenerando");
      }
    } else {
      noNewCount++;
      if (noNewCount >= 2) { log("meta_done", "Nada novo para preencher"); break; }
      const btn = await clickNextButton(page);
      if (btn) { log("meta_avanco", `Tentando avançar: ${btn}`); await sleep(2000); }
      else break;
    }
  }

  log("meta_campos", `Preenchidos: ${[...filled].join(", ")}`);
  return currentUsername;
}

// ── fluxo principal ───────────────────────────────────────────

export async function novaConta({ jobId, adsProfileId, input, sessaoDir, mediaDirs, log, onStatus, waitContinue, waitOtp }) {
  const { proxy, portalLink, codigoResgate, linkSaas, linkSuite, linkSticker, legendaSticker, nomeDestaque, bio } = input;
  let browser = null;

  const cleanup = async () => {
    try { if (browser) browser.disconnect(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}
  };

  try {
    // 1. Abrir perfil
    log("abrir_perfil", `Abrindo perfil ${adsProfileId}`);
    onStatus("criando", null, adsProfileId);
    const launched = await abrirPerfil(adsProfileId);
    const wsUrl = launched.ws?.puppeteer;
    if (!wsUrl) throw new Error("ws.puppeteer não retornado");

    browser = await puppeteer.connect({ browserWSEndpoint: wsUrl, defaultViewport: null });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    await enableFocusEmulation(page);

    // 2. Proxy — verificar IP e país
    if (proxy?.host) {
      log("verificar_proxy", `Esperado: ${proxy.host} (${proxy.country || "?"})`);
      await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
      await sleep(500);
      const ipData = await page.evaluate(() => { try { return JSON.parse(document.body.innerText); } catch { return {}; } });
      if (ipData.ip !== proxy.host) {
        log("proxy_errada", `IP real ${ipData.ip} ≠ esperado ${proxy.host}`);
        onStatus("caida", "PROXY_FORA"); await cleanup(); return;
      }
      if (proxy.country && ipData.country !== proxy.country) {
        log("proxy_pais", `País ${ipData.country} ≠ esperado ${proxy.country}`);
        onStatus("caida", "PROXY_PAIS"); await cleanup(); return;
      }
      if (typeof globalThis.__myPublicIp === "string" && ipData.ip === globalThis.__myPublicIp) {
        log("proxy_proprio", `IP é o próprio PC: ${ipData.ip}`);
        onStatus("caida", "PROXY_PROPRIO_IP"); await cleanup(); return;
      }
      log("proxy_ok", `IP: ${ipData.ip}, País: ${ipData.country}`);
    } else {
      log("verificar_proxy", "Sem proxy — usando IP direto");
    }

    // 3. Scroll de aquecimento rápido (3-5s)
    log("scroll_inicial", "Scroll rápido 3-5s");
    await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await dismissCookieConsent(page);
    const scrollEnd = Date.now() + 3000 + Math.random() * 2000;
    while (Date.now() < scrollEnd) {
      await page.evaluate(() => window.scrollBy(0, 300 + Math.random() * 400));
      await sleep(400 + Math.random() * 400);
    }

    // 4. Navegar para signup
    log("signup", "Abrindo formulário de cadastro");
    await page.goto("https://www.instagram.com/accounts/emailsignup/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
    await dismissCookieConsent(page);
    await sleep(2000);

    // 5. Detectar tipo de formulário
    const isClassic = await waitForSpa(page, () =>
      !!document.querySelector('input[name="fullName"]') &&
      !!document.querySelector('input[name="emailOrPhone"]')
    , 8000);

    try { await page.evaluate(() => true); } catch {
      log("signup_frame", "Frame perdido — recarregando");
      await page.goto("https://www.instagram.com/accounts/emailsignup/", { waitUntil: "load", timeout: NAV_TIMEOUT });
      await dismissCookieConsent(page);
      await sleep(2000);
    }

    // 6. Abrir portal em nova aba → obter email
    log("portal", "Abrindo portal de e-mail em nova aba");
    const portalPage = await browser.newPage();
    await enableFocusEmulation(portalPage);
    await portalPage.goto(portalLink, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await portalSetup(portalPage, codigoResgate, log);

    const portalEmail = await portalLerEmail(portalPage);
    if (!portalEmail) {
      log("portal_sem_email", "Não encontrou email no portal");
      onStatus("caida", "PORTAL_SEM_EMAIL");
      await cleanup();
      return;
    }
    log("portal_email", portalEmail);

    // Voltar para aba do IG
    await page.bringToFront();

    // Gerar dados
    const { nome, sobrenome, full } = randomName();
    const username = randomUsername(nome, sobrenome);
    const password = randomPassword();
    const birthday = randomBirthday();

    // 7. Preencher formulário
    let finalUsername;
    if (isClassic) {
      log("signup_tipo", "Formulário clássico detectado");
      finalUsername = await fillClassic(page, { full, username, password, birthday, email: portalEmail, log });
    } else {
      log("signup_tipo", "Formulário Conta Meta — multi-etapas");
      finalUsername = await fillMetaAccount(page, { full, username, password, birthday, email: portalEmail, log });
    }

    // 8. Captcha pré-OTP
    if (await checkCaptcha(page)) {
      log("captcha", "Captcha detectado");
      onStatus("caida", "CAPTCHA"); await cleanup(); return;
    }

    // 9. OTP — polling do portal a cada 1.5s por 180s
    log("otp_polling", "Aguardando OTP no portal");
    await portalPage.bringToFront();
    let otpCode = null;
    const otpDeadline = Date.now() + 180_000;
    while (Date.now() < otpDeadline) {
      otpCode = await portalLerOTP(portalPage);
      if (otpCode) break;
      await sleep(1500);
    }

    if (!otpCode) {
      log("otp_timeout", "OTP não chegou em 180s");
      onStatus("caida", "OTP_TIMEOUT"); await cleanup(); return;
    }
    log("otp_codigo", otpCode);

    await page.bringToFront();
    const otpInput = await page.$('input[name="confirmationCode"], input[name="email_confirmation_code"], input[name="code"]');
    if (otpInput) {
      await digitar(page, otpInput, otpCode);
      await randomDelay(...D_SMALL);
      const btn = await clickNextButton(page);
      log("otp_submit", btn || "submetido");
      await randomDelay(...D_MED);
    } else {
      log("otp_input_nao_encontrado", "Campo OTP não encontrado");
    }

    // Captcha pós-OTP
    if (await checkCaptcha(page)) {
      log("captcha_pos_otp", "Captcha detectado após OTP");
      onStatus("caida", "CAPTCHA"); await cleanup(); return;
    }

    // 10. Conta criada — ler @ e email da conta
    log("conta_criada", "Lendo @ e email da conta");
    await sleep(2000);
    await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await sleep(1500);
    const realUsername = await page.evaluate(() => {
      const input = document.querySelector('input[name="username"]');
      return input?.value ?? "";
    });
    finalUsername = realUsername || finalUsername;
    log("username", finalUsername);

    const realEmail = await page.evaluate(() => {
      const input = document.querySelector('input[name="email"], input[type="email"]');
      return input?.value ?? "";
    });
    log("email_conta", realEmail || portalEmail);

    const remark = `@${finalUsername} | ${realEmail || portalEmail} | ${password}`;
    try { await atualizarRemark(adsProfileId, remark); log("remark", "OK"); } catch (err) { log("remark_falha", err.message); }

    onStatus("convite", null, adsProfileId, finalUsername);

    // Fechar portal
    try { await portalPage.close(); } catch {}

    // Disconnect para o convite
    try { browser.disconnect(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}

    // 11. Esperar convite do testador (15 min)
    log("convite", "Aguardando convite do testador (15 min)");
    const continued = await waitContinue(15 * 60 * 1000);
    if (!continued) {
      log("convite_timeout", "Timeout do convite");
      onStatus("caida", "CONVITE_TIMEOUT"); return;
    }

    // 12. Reabrir perfil — aba por URL
    log("retomada", "Reabrindo perfil para aceitar convite");
    const relaunched = await abrirPerfil(adsProfileId);
    browser = await puppeteer.connect({ browserWSEndpoint: relaunched.ws.puppeteer, defaultViewport: null });
    const pages2 = await browser.pages();
    const page2 = pages2.find(p => p.url().includes("instagram.com")) || pages2[0] || await browser.newPage();
    page2.setDefaultNavigationTimeout(NAV_TIMEOUT);
    await enableFocusEmulation(page2);

    // 13. Aceitar convite do testador
    log("aceitar_convite", "Abrindo developers.facebook.com");
    await page2.goto("https://developers.facebook.com", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);
    if (!(await clickText(page2, /Settings/i))) log("convite_settings", "Settings não encontrado");
    await randomDelay(...D_SMALL);
    if (!(await clickText(page2, /Tester|Test/i))) log("convite_tester", "Tester não encontrado");
    await randomDelay(...D_SMALL);
    if (!(await clickText(page2, /Accept|Aceitar/i))) log("convite_accept", "Accept não encontrado");
    await randomDelay(...D_MED);

    // 14. Link SaaS: "Continuar com Instagram"
    log("link_saas", "Abrindo link SaaS");
    const saasPage = await browser.newPage();
    await enableFocusEmulation(saasPage);
    await saasPage.goto(linkSaas, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try {
        if (!(await clickText(saasPage, /Continuar com Instagram/i))) {
          log("profissional_btn", `Tentativa ${tentativa + 1}: botão não encontrado`);
          await randomDelay(...D_MED);
          continue;
        }
        await randomDelay(...D_MED);
        await clickText(saasPage, /Continuar|Continue/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Criador|Creator/i);
        await randomDelay(...D_MICRO);
        await clickText(saasPage, /Avançar|Next/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Avançar|Next/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Blog pessoal|Personal blog/i);
        await randomDelay(...D_MICRO);
        await clickText(saasPage, /Avançar|Next/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Continuar|Continue/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Concluir|Done/i);
        await randomDelay(...D_MED);
        await clickText(saasPage, /Continuar|Continue/i);
        await randomDelay(...D_SMALL);
        await clickText(saasPage, /Salvar|Save/i);
        break;
      } catch {
        log("profissional_tentativa", `Tentativa ${tentativa + 1} falhou`);
        if (tentativa >= 3) break;
        await randomDelay(...D_MED);
      }
    }

    const saasOk = await waitText(saasPage, /Conta conectada|conectada com sucesso|Continuar com Instagram/i, 10_000);
    if (!saasOk) {
      log("profissional_falhou", "SaaS não confirmou conexão");
      onStatus("caida", "SAAS_NAO_CONFIRMOU");
      await cleanup(); return;
    }
    log("profissional_ok", "Conta conectada no SaaS");
    onStatus("conectando");

    // 15. Link Suite: Aceitar
    log("link_suite", "Abrindo link Suite");
    const suitePage = await browser.newPage();
    await enableFocusEmulation(suitePage);
    await suitePage.goto(linkSuite, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);
    await clickText(suitePage, /Aceitar|Accept/i);
    await randomDelay(...D_SMALL);
    await clickText(suitePage, /Bloquear|Block/i);
    await randomDelay(...D_SMALL);
    await clickText(suitePage, /Close|Fechar|×/i);
    await randomDelay(...D_SMALL);

    // 16. Upload de story
    log("upload_story", "Create story + upload");
    await clickText(suitePage, /Create story|Criar story/i);
    await randomDelay(...D_MED);

    const storyFile = await pickMedia(mediaDirs?.story);
    if (storyFile) {
      const fileInput = await suitePage.$('input[type="file"]');
      if (fileInput) {
        await fileInput.evaluate((el) => { el.style.display = "block"; });
        await fileInput.setInputFiles(storyFile);
        log("story_upload", storyFile);
      } else {
        log("story_upload_falha", "input[type=file] não encontrado");
      }
    }
    await randomDelay(...D_MED);

    // 17. Sticker de link — usa linkSticker, não linkSaas
    const stickerUrl = linkSticker || linkSaas;
    log("sticker_link", `Adicionando sticker de link: ${stickerUrl.slice(0, 40)}`);
    if (await clickText(suitePage, /Edit|Editar/i)) {
      await randomDelay(...D_SMALL);
      await clickText(suitePage, /More stickers|Mais adesivos/i);
      await randomDelay(...D_SMALL);
      await clickText(suitePage, "Link", { exato: true });
      await randomDelay(...D_SMALL);
      const linkInput = await suitePage.$('input[placeholder*="URL"], input[placeholder*="link"], input[type="url"]');
      if (linkInput) { await digitar(suitePage, linkInput, stickerUrl); }
      if (legendaSticker) {
        const labelInput = await suitePage.$('input[placeholder*="label"], input[placeholder*="legenda"], input[placeholder*="Personalizar"]');
        if (labelInput) { await digitar(suitePage, labelInput, legendaSticker); }
      }
      await randomDelay(...D_SMALL);
      await clickText(suitePage, /Apply|Aplicar/i);
      await randomDelay(...D_MED);
    }

    await clickText(suitePage, /Share|Compartilhar/i);
    await randomDelay(...D_NAV);
    log("story_postado", "Story compartilhado");

    // 18. Editar perfil
    log("editar_perfil", "Configurando perfil");
    await suitePage.close();
    const igPage = (await browser.pages()).find(p => p.url().includes("instagram.com")) || (await browser.pages())[0] || await browser.newPage();
    await enableFocusEmulation(igPage);
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    // 19. Destaque
    if (nomeDestaque) {
      log("destaque", `Criando destaque: ${nomeDestaque}`);
      await igPage.goto(`https://www.instagram.com/${finalUsername}/`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
      await randomDelay(...D_NAV);
      if (await clickText(igPage, /\+ Novo|New|highlight/i)) {
        await randomDelay(...D_SMALL);
        const hNameInput = await igPage.$('input[placeholder*="nome"], input[placeholder*="Name"]');
        if (hNameInput) await digitar(igPage, hNameInput, nomeDestaque);
        await clickText(igPage, /Avançar|Next/i);
        await randomDelay(...D_SMALL);
        const storyItem = await igPage.$('[role="checkbox"], [role="option"], img[alt*="story"]');
        if (storyItem) await storyItem.click();
        await randomDelay(...D_MICRO);
        await clickText(igPage, /Avançar|Next/i);
        await randomDelay(...D_SMALL);
        await clickText(igPage, /Concluir|Done/i);
        await randomDelay(...D_MED);
      } else {
        log("destaque_btn", "Botão de destaque não encontrado");
      }
    }

    // 20. Foto de perfil + bio
    log("foto_bio", "Foto de perfil e bio");
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    const perfilFile = await pickMedia(mediaDirs?.perfil);
    if (perfilFile) {
      const avatarInput = await igPage.$('input[type="file"][accept*="image"]');
      if (avatarInput) {
        await avatarInput.evaluate((el) => { el.style.display = "block"; });
        await avatarInput.setInputFiles(perfilFile);
        log("foto_upload", perfilFile);
        await randomDelay(...D_MED);
      }
    }
    if (bio) {
      const bioField = await igPage.$('textarea[name="biography"], textarea[id*="bio"]');
      if (bioField) { await bioField.click({ clickCount: 3 }); await humanType(igPage, bio); await randomDelay(...D_SMALL); }
    }
    await clickText(igPage, /Salvar|Save/i);
    await randomDelay(...D_MED);

    // 21. Exportar cookies → disconnect → fechar → apagar perfil
    log("sessao", "Exportando cookies");
    try {
      const cookies = await igPage.cookies();
      await mkdir(sessaoDir, { recursive: true });
      const sessaoPath = join(sessaoDir, `${jobId}.json`);
      await writeFile(sessaoPath, JSON.stringify(cookies, null, 2), { mode: 0o600 });
      log("sessao_ok", sessaoPath);
      onStatus("conectada");
    } catch (err) {
      log("sessao_falha", err.message);
      onStatus("caida", "SESSAO_NAO_EXPORTADA");
    }

    try { browser.disconnect(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}
    try { await apagarPerfil(adsProfileId); } catch (err) { log("apagar_perfil_falha", err.message); }
    log("fim", "Fluxo completo");
  } catch (err) {
    log("erro_fatal", err.message);
    onStatus("caida", err.message.slice(0, 200));
    await cleanup();
  }
}

// ── utilitários ───────────────────────────────────────────────

const usedFiles = new Set();

async function pickMedia(dir) {
  if (!dir) return null;
  try {
    const files = (await readdir(dir)).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
    for (const f of files) {
      const full = join(dir, f);
      if (!usedFiles.has(full)) { usedFiles.add(full); return full; }
    }
  } catch {}
  return null;
}
