/**
 * Fluxo completo: criar conta no Instagram pelo AdsPower.
 *
 * Perfis pré-criados pelo usuário na UI do AdsPower (Windows desktop fingerprint).
 * O agente só abre, executa o signup e fecha.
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
// delays mínimos — velocidade é prioridade
const D_MICRO = [80, 200];     // entre campos
const D_SMALL = [200, 500];    // entre ações
const D_MED   = [500, 1000];   // entre etapas
const D_NAV   = [800, 1500];   // após navegação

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

    // 2. Verificar IP da proxy (se configurada no perfil)
    if (proxy && proxy.host) {
      log("verificar_proxy", `Esperado: ${proxy.host}`);
      await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
      await sleep(500);
      const ipData = await page.evaluate(() => {
        try { return JSON.parse(document.body.innerText); } catch { return {}; }
      });
      if (ipData.ip !== proxy.host) {
        onStatus("caida", "PROXY_FORA");
        await cleanup();
        return;
      }
      log("proxy_ok", `IP: ${ipData.ip}, País: ${ipData.country}`);
    } else {
      log("verificar_proxy", "Sem proxy — usando IP direto");
    }

    // 3. Scroll de aquecimento rápido (3-5s)
    log("scroll_inicial", "Scroll de aquecimento rápido");
    await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await dismissCookieConsent(page);

    const scrollTime = 3000 + Math.random() * 2000;
    const start = Date.now();
    while (Date.now() - start < scrollTime) {
      await page.evaluate(() => window.scrollBy(0, 300 + Math.random() * 400));
      await sleep(400 + Math.random() * 400);
    }

    // 4. Signup
    log("signup", "Abrindo formulário de cadastro");
    await page.goto("https://www.instagram.com/accounts/emailsignup/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
    await dismissCookieConsent(page);

    // Esperar SPA renderizar o form (até 12s)
    let formReady = await waitForSpa(page, () =>
      !!document.querySelector('input[name="fullName"]') ||
      !!document.querySelector('input[name="emailOrPhone"]')
    , 12000);

    // Tela de Conta Meta — clicar no botão de cadastro e tentar de novo
    if (!formReady) {
      log("signup", "Formulário clássico não apareceu — tratando tela de Conta Meta");

      // Dump do que aparece para diagnóstico
      const screenText = await page.evaluate(() => document.body.innerText.slice(0, 300));
      const curUrl = page.url();
      log("signup_debug", `URL: ${curUrl} | Tela: ${screenText.slice(0, 150)}`);

      // Tentar clicar em QUALQUER botão/link que leve ao cadastro
      const clicked = await page.evaluate(() => {
        // Procurar botões com texto de cadastro
        const all = [...document.querySelectorAll("a, button, [role='button'], span[role='link'], div[role='button']")];
        for (const el of all) {
          const t = (el.textContent || "").trim().toLowerCase();
          if (/cadastr|sign.?up|create.?account|criar.?conta|registr|comec|get started|começar/i.test(t)) {
            el.click();
            return t;
          }
        }
        // Se não achou, clicar o maior botão da página (geralmente é o CTA principal)
        const btns = [...document.querySelectorAll("button, [role='button']")].filter(b => {
          const r = b.getBoundingClientRect();
          return r.width > 100 && r.height > 30;
        });
        if (btns.length) {
          btns.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return (rb.width * rb.height) - (ra.width * ra.height);
          });
          btns[0].click();
          return `(CTA: ${btns[0].textContent?.trim().slice(0, 50)})`;
        }
        return null;
      });

      if (clicked) {
        log("signup", `Clicou: ${clicked}`);
        await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
        await sleep(2000);

        // Ver se agora temos o form
        formReady = await waitForSpa(page, () =>
          !!document.querySelector('input[name="fullName"]') ||
          !!document.querySelector('input[name="emailOrPhone"]')
        , 10000);

        if (!formReady) {
          // Se foi para accounts.meta.com, tentar navegar de volta
          const url2 = page.url();
          log("signup_debug2", `Pós-clique URL: ${url2}`);

          if (url2.includes("accounts.meta.com")) {
            // Dentro do Meta Accounts — procurar formulário Meta
            const metaFormReady = await waitForSpa(page, () =>
              !!document.querySelector('input[name="firstname"]') ||
              !!document.querySelector('input[name="email"]') ||
              !!document.querySelector('input[type="email"]') ||
              !!document.querySelector('input[name="fullname"]')
            , 8000);

            if (metaFormReady) {
              log("signup", "Formulário do Meta Accounts detectado — usando fluxo Meta");
              // O formulário está no accounts.meta.com — preencher ali mesmo
              // (os campos podem ter nomes diferentes)
            } else {
              // Voltar para emailsignup
              log("signup", "Voltando para emailsignup do Instagram");
              await page.goto("https://www.instagram.com/accounts/emailsignup/", {
                waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
              });
              await sleep(2000);
              formReady = await waitForSpa(page, () =>
                !!document.querySelector('input[name="fullName"]') ||
                !!document.querySelector('input[name="emailOrPhone"]')
              , 10000);
            }
          }
        }
      } else {
        log("signup", "Nenhum botão de cadastro encontrado na página");
      }
    }

    // Verificar captcha
    const hasCaptcha = await page.evaluate(() =>
      !!document.querySelector("iframe[src*='captcha']") || !!document.querySelector("[data-testid='captcha']")
    );
    if (hasCaptcha) {
      log("captcha", "Captcha detectado");
      onStatus("caida", "CAPTCHA");
      await cleanup();
      return;
    }

    // Gerar dados
    const { nome, sobrenome, full } = randomName();
    const username = randomUsername(nome, sobrenome);
    const password = randomPassword();
    const birthday = randomBirthday();

    // 5. Preencher formulário — detectar qual form temos
    let nameInput = await page.$('input[name="fullName"]');
    let emailInput = await page.$('input[name="emailOrPhone"]');

    // Se não achou os inputs clássicos, tentar variantes do Meta Accounts
    if (!nameInput) {
      nameInput = await page.$('input[name="firstname"]') ||
                  await page.$('input[name="fullname"]') ||
                  await page.$('input[name="name"]') ||
                  await page.$('input[aria-label*="nome" i]') ||
                  await page.$('input[aria-label*="name" i]');
    }
    if (!emailInput) {
      emailInput = await page.$('input[name="email"]') ||
                   await page.$('input[type="email"]') ||
                   await page.$('input[aria-label*="email" i]');
    }

    if (!nameInput && !emailInput) {
      const html = await page.evaluate(() => document.body.innerText.slice(0, 500));
      const url = page.url();
      throw new Error(`Formulário de cadastro não encontrado (${url}). Tela: ${html.slice(0, 200)}`);
    }

    // Abrir portal de e-mail em PARALELO — enquanto o form já está pronto
    log("portal_email", "Abrindo portal de e-mail");
    const portalPage = await browser.newPage();
    await enableFocusEmulation(portalPage);
    // Não bloquear — navegar em background
    const portalReady = portalPage.goto(portalLink, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });

    // Preencher nome enquanto portal carrega
    await page.bringToFront();

    if (nameInput) {
      await nameInput.click();
      await humanType(page, full);
      await randomDelay(...D_MICRO);
    }

    // Esperar portal carregar e pegar o email
    await portalReady;
    await sleep(500);
    await portalPage.bringToFront();

    try { await clickCenter(portalPage, 'a[href*="inbox"], button:has-text("Continue")'); } catch {}
    await randomDelay(...D_SMALL);
    try { await clickCenter(portalPage, 'button:has-text("Start OTP"), a:has-text("Start OTP")'); } catch {}
    await randomDelay(...D_SMALL);

    let email = await portalPage.evaluate(() => {
      const el = document.querySelector('[data-testid="email-address"], .email-address, [class*="email"]');
      if (el) return el.textContent?.trim() ?? "";
      const els = Array.from(document.querySelectorAll("*"));
      for (const e of els) {
        const t = e.textContent?.trim() ?? "";
        if (t.includes("@") && t.includes(".") && t.length < 100 && !t.includes(" ")) return t;
      }
      return "";
    });
    log("email", email || "(não encontrado)");

    // Voltar ao Instagram e continuar preenchendo
    await page.bringToFront();

    if (emailInput) {
      await emailInput.click();
      await humanType(page, email);
      await randomDelay(...D_MICRO);
    }

    // Username
    const usernameInput = await page.$('input[name="username"]');
    if (usernameInput) {
      await usernameInput.click();
      await humanType(page, username);
      await randomDelay(...D_MICRO);
    }

    // Password
    const passwordInput = await page.$('input[name="password"]') || await page.$('input[type="password"]');
    if (passwordInput) {
      await passwordInput.click();
      await humanType(page, password);
      await randomDelay(...D_SMALL);
    }

    // Submit
    log("signup_submit", "Enviando formulário");
    try { await clickCenter(page, 'button[type="submit"]'); } catch {}
    await randomDelay(...D_MED);

    // Birthday
    const monthSel = await page.$('select[title*="Month"], select[name="month"]');
    if (monthSel) {
      log("birthday", `${birthday.day}/${birthday.month}/${birthday.year}`);
      await monthSel.select(String(birthday.month));
      const daySel = await page.$('select[title*="Day"], select[name="day"]');
      if (daySel) await daySel.select(String(birthday.day));
      const yearSel = await page.$('select[title*="Year"], select[name="year"]');
      if (yearSel) await yearSel.select(String(birthday.year));
      await randomDelay(...D_SMALL);
      try { await clickCenter(page, 'button[type="button"]:not([aria-label])'); } catch {}
      await randomDelay(...D_MED);
    }

    // 6. Aguardar OTP no portal (polling a cada 1.5s)
    log("aguardar_otp", "Esperando código OTP (180s)");
    await portalPage.bringToFront();
    let otp = "";
    const otpDeadline = Date.now() + 180_000;
    while (Date.now() < otpDeadline) {
      await sleep(1500);
      try { await portalPage.reload({ waitUntil: "domcontentloaded", timeout: 15000 }); } catch {}
      const code = await portalPage.evaluate(() => {
        const els = Array.from(document.querySelectorAll("*"));
        for (const el of els) {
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
    const otpInput = await page.$('input[name="confirmationCode"], input[name="email_confirmation_code"]');
    if (otpInput) {
      await otpInput.click();
      await humanType(page, otp);
      await randomDelay(...D_SMALL);
      const nextBtn = await page.$('button[type="button"], button[type="submit"]');
      if (nextBtn) await nextBtn.click();
    }
    await randomDelay(...D_MED);

    // Verificar captcha pós-OTP
    const hasCaptcha2 = await page.evaluate(() =>
      !!document.querySelector("iframe[src*='captcha']") || !!document.querySelector("[data-testid='captcha']")
    );
    if (hasCaptcha2) {
      log("captcha_pos_otp", "Captcha detectado após OTP");
      onStatus("caida", "CAPTCHA");
      await cleanup();
      return;
    }

    // 7. Conta criada — ler o @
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

    // Salvar credenciais no remark do perfil AdsPower
    const remark = `@${finalUsername} | ${email} | ${password}`;
    try {
      await atualizarRemark(adsProfileId, remark);
      log("remark", "Credenciais salvas no perfil AdsPower");
    } catch (err) {
      log("remark_falha", err.message);
    }

    onStatus("convite", null, adsProfileId, finalUsername);

    // Fechar browser para o convite
    try { await browser.close(); } catch {}
    browser = null;
    try { await fecharPerfil(adsProfileId); } catch {}

    // 8. Esperar botão Continuar (timeout 15 min)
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

    // 9. Aceitar convite do testador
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
    } catch (err) {
      log("convite_aceitar_falha", err.message);
    }

    // 10. Link SaaS: "Continuar com Instagram"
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
        log("profissional_tentativa", `Tentativa ${tentativa + 1} falhou, voltando`);
        if (tentativa >= 3) break;
        await randomDelay(...D_MED);
      }
    }

    if (!profissionalOk) {
      log("profissional_falhou", "Não conseguiu completar o fluxo profissional após 4 tentativas");
      onStatus("caida", "PROFISSIONAL_FALHOU");
      await cleanup();
      return;
    }
    onStatus("conectando");

    // 11. Link Suite: Aceitar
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

    // 12. Upload de story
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
        log("story_upload_falha", "input[type=file] não encontrado na suíte");
      }
    }
    await randomDelay(...D_MED);

    // 13. Sticker de link
    log("sticker_link", "Adicionando sticker de link");
    try {
      await clickCenter(suitePage, 'button:has-text("Edit"), button:has-text("Editar")');
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("More stickers"), button:has-text("Mais adesivos")');
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("Link")');
      await randomDelay(...D_SMALL);

      const linkInput = await suitePage.$('input[placeholder*="URL"], input[placeholder*="link"], input[type="url"]');
      if (linkInput) {
        await linkInput.click();
        await humanType(suitePage, linkSaas);
      }
      if (legendaSticker) {
        const labelInput = await suitePage.$('input[placeholder*="label"], input[placeholder*="legenda"], input[placeholder*="Personalizar"]');
        if (labelInput) {
          await labelInput.click();
          await humanType(suitePage, legendaSticker);
        }
      }
      await randomDelay(...D_SMALL);
      await clickCenter(suitePage, 'button:has-text("Apply"), button:has-text("Aplicar")');
      await randomDelay(...D_MED);
    } catch (err) {
      log("sticker_falha", err.message);
    }

    try { await clickCenter(suitePage, 'button:has-text("Share"), button:has-text("Compartilhar")'); } catch {}
    await randomDelay(...D_NAV);
    log("story_postado", "Story compartilhado");

    // 14. Instagram: Editar perfil
    log("editar_perfil", "Configurando perfil");
    await suitePage.close();
    const igPage = (await browser.pages())[0] || await browser.newPage();
    await enableFocusEmulation(igPage);
    await igPage.goto("https://www.instagram.com/accounts/edit/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
    await randomDelay(...D_NAV);

    // 15. Destaque
    if (nomeDestaque) {
      log("destaque", `Criando destaque: ${nomeDestaque}`);
      await igPage.goto("https://www.instagram.com/" + finalUsername + "/", {
        waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
      });
      await randomDelay(...D_NAV);

      try {
        await clickCenter(igPage, 'button:has-text("+ Novo"), button:has-text("New"), [aria-label*="highlight"]');
        await randomDelay(...D_SMALL);
        const hNameInput = await igPage.$('input[placeholder*="nome"], input[placeholder*="Name"]');
        if (hNameInput) {
          await hNameInput.click();
          await humanType(igPage, nomeDestaque);
        }
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(...D_SMALL);
        const storyItem = await igPage.$('[role="checkbox"], [role="option"], img[alt*="story"]');
        if (storyItem) await storyItem.click();
        await randomDelay(...D_MICRO);
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(...D_SMALL);
        await clickCenter(igPage, 'button:has-text("Concluir"), button:has-text("Done")');
        await randomDelay(...D_MED);
      } catch (err) {
        log("destaque_falha", err.message);
      }
    }

    // 16. Foto de perfil + bio
    log("foto_bio", "Foto de perfil e bio");
    await igPage.goto("https://www.instagram.com/accounts/edit/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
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
      if (bioField) {
        await bioField.click({ clickCount: 3 });
        await humanType(igPage, bio);
        await randomDelay(...D_SMALL);
      }
    }

    try { await clickCenter(igPage, 'button:has-text("Salvar"), button[type="submit"]'); } catch {}
    await randomDelay(...D_MED);

    // 17. Exportar sessão (cookies)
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

    // 18. Cleanup — só fecha, NÃO apaga o perfil
    await cleanup();
    log("fim", "Fluxo completo");
  } catch (err) {
    log("erro_fatal", err.message);
    onStatus("caida", err.message.slice(0, 200));
    await cleanup();
  }
}

const usedFiles = new Set();

async function pickMedia(dir) {
  if (!dir) return null;
  try {
    const files = (await readdir(dir)).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
    for (const f of files) {
      const full = join(dir, f);
      if (!usedFiles.has(full)) {
        usedFiles.add(full);
        return full;
      }
    }
  } catch {}
  return null;
}
