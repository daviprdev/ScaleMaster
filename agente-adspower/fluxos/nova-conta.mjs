/**
 * Fluxo completo: criar conta no Instagram pelo AdsPower.
 *
 * Suporta dois formatos de signup:
 * - Clássico: todos os campos numa tela (fullName, emailOrPhone, username, password)
 * - Conta Meta: multi-etapas (um campo por tela), começa com "Número de celular ou email"
 *
 * Regras:
 * - Nada de puppeteer.launch. Só puppeteer.connect no ws.puppeteer.
 * - Upload por setInputFiles em input[type=file].
 * - Captcha = caida + CAPTCHA. Sem espera, sem retry.
 * - Convite = pausa. Timeout 15 min.
 * - Perfil NÃO é apagado (pré-criado pelo usuário).
 */
import puppeteer from "puppeteer-core";
import { readdir, writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { abrirPerfil, fecharPerfil, atualizarRemark } from "../lib/api.mjs";
import {
  humanType, safeType, clickCenter, enableFocusEmulation,
  dismissCookieConsent, waitForSpa,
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
    // fallback: maior botão submit/button visível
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

// ── fluxo principal ────────────────────────────────────────────

export async function novaConta({ jobId, adsProfileId, input, sessaoDir, mediaDirs, log, onStatus, waitContinue, waitOtp }) {
  const { proxy, portalLink, linkSaas, linkSuite, legendaSticker, nomeDestaque, bio } = input;
  let browser = null;

  const cleanup = async () => {
    try { if (browser) await browser.close(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}
  };

  try {
    // 1. Abrir perfil pré-criado
    log("abrir_perfil", `Abrindo perfil ${adsProfileId}`);
    onStatus("criando", null, adsProfileId);
    const launched = await abrirPerfil(adsProfileId);
    const wsUrl = launched.ws?.puppeteer;
    if (!wsUrl) throw new Error("ws.puppeteer não retornado pelo AdsPower");

    browser = await puppeteer.connect({ browserWSEndpoint: wsUrl, defaultViewport: null });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    await enableFocusEmulation(page);

    // 2. Verificar IP da proxy
    if (proxy && proxy.host) {
      log("verificar_proxy", `Esperado: ${proxy.host}`);
      await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
      await sleep(500);
      const ipData = await page.evaluate(() => { try { return JSON.parse(document.body.innerText); } catch { return {}; } });
      if (ipData.ip !== proxy.host) { onStatus("caida", "PROXY_FORA"); await cleanup(); return; }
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

    // Gerar dados
    const { nome, sobrenome, full } = randomName();
    const username = randomUsername(nome, sobrenome);
    const password = randomPassword();
    const birthday = randomBirthday();

    // 5. Obter email do portal (em paralelo com detecção do form)
    log("portal_email", "Abrindo portal de e-mail");
    const portalPage = await browser.newPage();
    await enableFocusEmulation(portalPage);
    const portalNav = portalPage.goto(portalLink, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });

    // Detectar tipo de formulário
    await page.bringToFront();
    const isClassic = await waitForSpa(page, () =>
      !!document.querySelector('input[name="fullName"]') &&
      !!document.querySelector('input[name="emailOrPhone"]')
    , 8000);

    // Enquanto isso, pegar o email do portal
    await portalNav.catch(() => {});
    await portalPage.bringToFront();
    await sleep(500);
    try { await clickCenter(portalPage, 'a[href*="inbox"], button:has-text("Continue")'); } catch {}
    await randomDelay(...D_SMALL);
    try { await clickCenter(portalPage, 'button:has-text("Start OTP"), a:has-text("Start OTP")'); } catch {}
    await randomDelay(...D_SMALL);

    let email = await portalPage.evaluate(() => {
      const el = document.querySelector('[data-testid="email-address"], .email-address, [class*="email"]');
      if (el) return el.textContent?.trim() ?? "";
      for (const e of document.querySelectorAll("*")) {
        const t = e.textContent?.trim() ?? "";
        if (t.includes("@") && t.includes(".") && t.length < 100 && !t.includes(" ")) return t;
      }
      return "";
    });
    log("email", email || "(não encontrado)");

    await page.bringToFront();

    // 6. Preencher — Clássico ou Conta Meta
    if (isClassic) {
      log("signup_tipo", "Formulário clássico detectado");
      await fillClassic(page, { email, full, username, password, birthday, log });
    } else {
      log("signup_tipo", "Formulário Conta Meta detectado — fluxo multi-etapas");
      await fillMetaAccount(page, { email, full, username, password, birthday, log });
    }

    // 7. Captcha pré-OTP
    if (await checkCaptcha(page)) {
      log("captcha", "Captcha detectado");
      onStatus("caida", "CAPTCHA");
      await cleanup();
      return;
    }

    // 8. Aguardar OTP no portal (polling a cada 1.5s)
    log("aguardar_otp", "Esperando código OTP (180s)");
    await portalPage.bringToFront();
    let otp = "";
    const otpDeadline = Date.now() + 180_000;
    while (Date.now() < otpDeadline) {
      await sleep(1500);
      try { await portalPage.reload({ waitUntil: "domcontentloaded", timeout: 15000 }); } catch {}
      const code = await portalPage.evaluate(() => {
        for (const el of document.querySelectorAll("*")) {
          const t = el.textContent?.trim() ?? "";
          if (/^\d{6}$/.test(t)) return t;
        }
        return "";
      });
      if (code) { otp = code; break; }
    }
    if (!otp) {
      log("otp_timeout", "OTP não recebido em 180s");
      onStatus("caida", "OTP_TIMEOUT");
      await cleanup();
      return;
    }
    log("otp_recebido", otp);

    // Colar OTP no Instagram
    await page.bringToFront();
    const otpInput = await page.$('input[name="confirmationCode"], input[name="email_confirmation_code"]')
      || await page.$('input[type="text"], input[type="number"]');
    if (otpInput) {
      await otpInput.click();
      await humanType(page, otp);
      await randomDelay(...D_SMALL);
      await clickNextButton(page);
    }
    await randomDelay(...D_MED);

    // Captcha pós-OTP
    if (await checkCaptcha(page)) {
      log("captcha_pos_otp", "Captcha detectado após OTP");
      onStatus("caida", "CAPTCHA");
      await cleanup();
      return;
    }

    // 9. Conta criada — ler o @
    log("conta_criada", "Lendo @ da conta");
    await sleep(1500);
    await page.goto("https://www.instagram.com/accounts/edit/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
    await sleep(1500);
    const realUsername = await page.evaluate(() => {
      const input = document.querySelector('input[name="username"]');
      return input?.value ?? "";
    });
    const finalUsername = realUsername || username;
    log("username", finalUsername);

    // Salvar credenciais no remark
    const remark = `@${finalUsername} | ${email} | ${password}`;
    try { await atualizarRemark(adsProfileId, remark); log("remark", "OK"); } catch (err) { log("remark_falha", err.message); }

    onStatus("convite", null, adsProfileId, finalUsername);

    // Fechar browser para o convite
    try { await browser.close(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}

    // 10. Esperar botão Continuar (timeout 15 min)
    log("convite", "Aguardando convite do testador (15 min)");
    const continued = await waitContinue(15 * 60 * 1000);
    if (!continued) {
      log("convite_timeout", "Timeout do convite");
      onStatus("caida", "CONVITE_TIMEOUT");
      return;
    }

    // Reabrir perfil
    log("retomada", "Reabrindo perfil para aceitar convite");
    const relaunched = await abrirPerfil(adsProfileId);
    browser = await puppeteer.connect({ browserWSEndpoint: relaunched.ws.puppeteer, defaultViewport: null });
    const pages2 = await browser.pages();
    const page2 = pages2[0] || await browser.newPage();
    page2.setDefaultNavigationTimeout(NAV_TIMEOUT);
    await enableFocusEmulation(page2);

    // 11. Aceitar convite do testador
    log("aceitar_convite", "Abrindo developers.facebook.com");
    await page2.goto("https://developers.facebook.com", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);
    try {
      await clickCenter(page2, 'a[href*="settings"], [role="link"]:has-text("Settings")');
      await randomDelay(...D_SMALL);
      await clickCenter(page2, 'a[href*="tester"], [role="link"]:has-text("Tester")');
      await randomDelay(...D_SMALL);
      await clickCenter(page2, 'button:has-text("Accept"), button:has-text("Aceitar")');
      await randomDelay(...D_MED);
    } catch (err) { log("convite_aceitar_falha", err.message); }

    // 12. Link SaaS: "Continuar com Instagram"
    log("link_saas", "Abrindo link SaaS");
    const saasPage = await browser.newPage();
    await enableFocusEmulation(saasPage);
    await saasPage.goto(linkSaas, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    let profissionalOk = false;
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try {
        await clickCenter(saasPage, 'button:has-text("Continuar com Instagram"), a:has-text("Continuar com Instagram")');
        await randomDelay(...D_MED);
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, 'button:has-text("Criador"), [role="radio"]:has-text("Criador")'); } catch {}
        await randomDelay(...D_MICRO);
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, '[role="option"]:has-text("Blog pessoal"), button:has-text("Blog pessoal")'); } catch {}
        await randomDelay(...D_MICRO);
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, 'button:has-text("Concluir"), button:has-text("Done")'); } catch {}
        await randomDelay(...D_MED);
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(...D_SMALL);
        try { await clickCenter(saasPage, 'button:has-text("Salvar"), button:has-text("Save")'); } catch {}
        profissionalOk = true;
        break;
      } catch {
        log("profissional_tentativa", `Tentativa ${tentativa + 1} falhou`);
        if (tentativa >= 3) break;
        await randomDelay(...D_MED);
      }
    }

    if (!profissionalOk) {
      log("profissional_falhou", "Fluxo profissional falhou após 4 tentativas");
      onStatus("caida", "PROFISSIONAL_FALHOU");
      await cleanup();
      return;
    }
    onStatus("conectando");

    // 13. Link Suite: Aceitar
    log("link_suite", "Abrindo link Suite");
    const suitePage = await browser.newPage();
    await enableFocusEmulation(suitePage);
    await suitePage.goto(linkSuite, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);
    try { await clickCenter(suitePage, 'button:has-text("Aceitar"), button:has-text("Accept")'); } catch {}
    await randomDelay(...D_SMALL);
    try { await clickCenter(suitePage, 'button:has-text("Bloquear"), button:has-text("Block")'); } catch {}
    await randomDelay(...D_SMALL);
    try { await clickCenter(suitePage, '[aria-label="Close"], [aria-label="Fechar"], button:has-text("×")'); } catch {}
    await randomDelay(...D_SMALL);

    // 14. Upload de story
    log("upload_story", "Create story + upload");
    try { await clickCenter(suitePage, 'button:has-text("Create story"), a:has-text("Create story"), button:has-text("Criar story")'); } catch {}
    await randomDelay(...D_MED);

    const storyFile = await pickMedia(mediaDirs.story);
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

    // 15. Sticker de link
    log("sticker_link", "Adicionando sticker de link");
    try {
      await clickCenter(suitePage, 'button:has-text("Edit"), button:has-text("Editar")');
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("More stickers"), button:has-text("Mais adesivos")');
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("Link")');
      await randomDelay(...D_SMALL);
      const linkInput = await suitePage.$('input[placeholder*="URL"], input[placeholder*="link"], input[type="url"]');
      if (linkInput) { await linkInput.click(); await humanType(suitePage, linkSaas); }
      if (legendaSticker) {
        const labelInput = await suitePage.$('input[placeholder*="label"], input[placeholder*="legenda"], input[placeholder*="Personalizar"]');
        if (labelInput) { await labelInput.click(); await humanType(suitePage, legendaSticker); }
      }
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("Apply"), button:has-text("Aplicar")');
      await randomDelay(...D_MED);
    } catch (err) { log("sticker_falha", err.message); }

    try { await clickCenter(suitePage, 'button:has-text("Share"), button:has-text("Compartilhar")'); } catch {}
    await randomDelay(...D_NAV);
    log("story_postado", "Story compartilhado");

    // 16. Editar perfil
    log("editar_perfil", "Configurando perfil");
    await suitePage.close();
    const igPage = (await browser.pages())[0] || await browser.newPage();
    await enableFocusEmulation(igPage);
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    // 17. Destaque
    if (nomeDestaque) {
      log("destaque", `Criando destaque: ${nomeDestaque}`);
      await igPage.goto(`https://www.instagram.com/${finalUsername}/`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
      await randomDelay(...D_NAV);
      try {
        await clickCenter(igPage, 'button:has-text("+ Novo"), button:has-text("New"), [aria-label*="highlight"]');
        await randomDelay(...D_SMALL);
        const hNameInput = await igPage.$('input[placeholder*="nome"], input[placeholder*="Name"]');
        if (hNameInput) { await hNameInput.click(); await humanType(igPage, nomeDestaque); }
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(...D_SMALL);
        const storyItem = await igPage.$('[role="checkbox"], [role="option"], img[alt*="story"]');
        if (storyItem) await storyItem.click();
        await randomDelay(...D_MICRO);
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(...D_SMALL);
        await clickCenter(igPage, 'button:has-text("Concluir"), button:has-text("Done")');
        await randomDelay(...D_MED);
      } catch (err) { log("destaque_falha", err.message); }
    }

    // 18. Foto de perfil + bio
    log("foto_bio", "Foto de perfil e bio");
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await randomDelay(...D_NAV);

    const perfilFile = await pickMedia(mediaDirs.perfil);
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
    try { await clickCenter(igPage, 'button:has-text("Salvar"), button[type="submit"]'); } catch {}
    await randomDelay(...D_MED);

    // 19. Exportar sessão (cookies)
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

    await cleanup();
    log("fim", "Fluxo completo");
  } catch (err) {
    log("erro_fatal", err.message);
    onStatus("caida", err.message.slice(0, 200));
    await cleanup();
  }
}

// ── Fluxo clássico (todos os campos numa tela) ────────────────

async function fillClassic(page, { email, full, username, password, birthday, log }) {
  log("classic", "Preenchendo formulário clássico");

  await clickAndType(page, 'input[name="emailOrPhone"]', email);
  await randomDelay(...D_MICRO);
  await clickAndType(page, 'input[name="fullName"]', full);
  await randomDelay(...D_MICRO);
  await clickAndType(page, 'input[name="username"]', username);
  await randomDelay(...D_MICRO);
  await clickAndType(page, 'input[name="password"]', password);
  await randomDelay(...D_SMALL);

  log("signup_submit", "Enviando formulário");
  try { await clickCenter(page, 'button[type="submit"]'); } catch {}
  await randomDelay(...D_MED);

  // Birthday (aparece após submit)
  await fillBirthday(page, birthday, log);
}

// ── Fluxo Conta Meta (multi-etapas) ───────────────────────────

async function fillMetaAccount(page, { email, full, username, password, birthday, log }) {
  // Mapa de dados por tipo de campo
  const dataMap = {
    email: email,
    fullname: full,
    username: username,
    password: password,
  };
  const filled = new Set();

  for (let screen = 0; screen < 10; screen++) {
    // Dump da tela para diagnóstico
    const url = page.url();
    const screenText = await page.evaluate(() => document.body.innerText.slice(0, 200));
    log("meta_tela", `[${screen}] ${url.slice(0, 60)} | ${screenText.slice(0, 80).replace(/\n/g, " ")}`);

    // Captcha?
    if (await checkCaptcha(page)) throw new Error("CAPTCHA");

    // Já chegou na tela de OTP? Parar aqui.
    const otpInput = await page.$('input[name="confirmationCode"], input[name="email_confirmation_code"]');
    if (otpInput) { log("meta_signup", "Tela de OTP alcançada"); break; }

    // Birthday? (selects de mês/dia/ano)
    const monthSel = await page.$('select[title*="Month"], select[title*="Mês"], select[name="month"]');
    if (monthSel) {
      await fillBirthday(page, birthday, log);
      filled.add("birthday");
      await sleep(1500);
      continue;
    }

    // Encontrar inputs visíveis na tela atual
    const inputs = await getVisibleInputs(page);
    if (inputs.length === 0) {
      // Sem inputs — pode ser tela intermediária, tentar avançar
      log("meta_tela", "Sem inputs visíveis — tentando avançar");
      const btnText = await clickNextButton(page);
      if (!btnText) { log("meta_tela", "Sem botão para avançar — saindo"); break; }
      log("meta_tela", `Clicou: ${btnText}`);
      await sleep(2000);
      continue;
    }

    let filledSomething = false;
    for (const info of inputs) {
      const kind = classifyInput(info);

      // Já preencheu este tipo? Pular
      if (filled.has(kind)) continue;

      const value = dataMap[kind];
      if (!value && kind !== "unknown") continue;

      // Para "unknown", tentar adivinhar: se parece input de texto genérico
      // e ainda não preenchemos email, usar email; senão nome
      let fillValue = value;
      if (kind === "unknown") {
        if (!filled.has("email")) fillValue = email;
        else if (!filled.has("fullname")) fillValue = full;
        else continue;
      }

      // Buscar o elemento pelo seletor mais específico possível
      const selector = info.name
        ? `input[name="${info.name}"]`
        : info.id
          ? `input#${info.id}`
          : info.type === "password"
            ? 'input[type="password"]'
            : `input[aria-label="${info.ariaLabel}"]`;

      const el = await page.$(selector);
      if (!el) continue;

      const label = kind === "unknown"
        ? (filled.has("email") ? "fullname" : "email")
        : kind;

      log("meta_preencher", `${label}: ${fillValue.slice(0, 30)}... (${selector.slice(0, 50)})`);
      await el.click();
      await humanType(page, fillValue);
      filled.add(kind === "unknown" ? label : kind);
      filledSomething = true;
      await randomDelay(...D_MICRO);
    }

    if (filledSomething || inputs.length > 0) {
      log("meta_submit", "Avançando");
      await randomDelay(...D_SMALL);
      const btnText = await clickNextButton(page);
      log("meta_submit", btnText || "(nenhum botão)");
      await sleep(2000);
    }
  }

  log("meta_signup", `Campos preenchidos: ${[...filled].join(", ")}`);
}

// ── utilitários ────────────────────────────────────────────────

async function clickAndType(page, selector, text) {
  const el = await page.$(selector);
  if (!el) return;
  await el.click();
  await humanType(page, text);
}

async function fillBirthday(page, birthday, log) {
  const monthSel = await page.$('select[title*="Month"], select[title*="Mês"], select[name="month"]');
  if (!monthSel) return;
  log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
  await monthSel.select(String(birthday.month));
  const daySel = await page.$('select[title*="Day"], select[title*="Dia"], select[name="day"]');
  if (daySel) await daySel.select(String(birthday.day));
  const yearSel = await page.$('select[title*="Year"], select[title*="Ano"], select[name="year"]');
  if (yearSel) await yearSel.select(String(birthday.year));
  await randomDelay(...D_SMALL);
  await clickNextButton(page);
  await randomDelay(...D_MED);
}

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
