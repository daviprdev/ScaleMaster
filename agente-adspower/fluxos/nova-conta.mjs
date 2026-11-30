/**
 * Fluxo completo: criar conta no Instagram pelo AdsPower.
 *
 * Regras:
 * - Nada de puppeteer.launch. Só puppeteer.connect no ws.puppeteer.
 * - Upload por setInputFiles em input[type=file].
 * - Captcha = caida + CAPTCHA. Sem espera, sem retry.
 * - Convite = pausa. Aviso sonoro, timeout 15 min.
 * - Perfil apagado ao fim, sempre (sucesso, falha, captcha).
 */
import puppeteer from "puppeteer-core";
import { readdir } from "fs/promises";
import { join } from "path";
import {
  criarPerfil, abrirPerfil, fecharPerfil, apagarPerfil, listarPerfis,
} from "../lib/api.mjs";
import { humanType, clickCenter } from "../lib/input.mjs";
import {
  randomName, randomUsername, randomPassword, randomBirthday,
  sleep, randomDelay, iphoneFingerprint,
} from "../lib/util.mjs";

const MAX_DELETE_RETRIES = 3;

export async function novaConta({ jobId, input, sessaoDir, mediaDirs, log, onStatus, waitContinue }) {
  const { proxy, portalLink, linkSaas, linkSuite, legendaSticker, nomeDestaque, bio } = input;
  let perfilId = null;
  let browser = null;

  const cleanup = async () => {
    try { if (browser) await browser.close(); } catch {}
    browser = null;
    if (perfilId) {
      try { await fecharPerfil(perfilId); } catch {}
      try { await apagarPerfil(perfilId); } catch {}
      for (let i = 0; i < MAX_DELETE_RETRIES; i++) {
        await sleep(2000);
        const list = await listarPerfis();
        const found = (list?.list ?? []).find((p) => p.user_id === perfilId);
        if (!found) return;
      }
      log("PERFIL_FANTASMA", `Perfil ${perfilId} não foi apagado após ${MAX_DELETE_RETRIES} tentativas`);
    }
  };

  try {
    // 1. Criar perfil
    log("criar_perfil", "Criando perfil no AdsPower");
    const fp = iphoneFingerprint(proxy);
    const perfil = await criarPerfil({
      name: `job-${jobId}`,
      proxy,
      fingerprint: fp,
    });
    perfilId = perfil.id;
    onStatus("criando", null, perfilId);

    // 2. Abrir e conectar
    log("abrir_perfil", `Perfil ${perfilId}`);
    const launched = await abrirPerfil(perfilId);
    const wsUrl = launched.ws?.puppeteer;
    if (!wsUrl) throw new Error("ws.puppeteer não retornado pelo AdsPower");
    browser = await puppeteer.connect({ browserWSEndpoint: wsUrl, defaultViewport: null });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();

    // 3. Verificar IP da proxy
    if (proxy && proxy.host) {
      log("verificar_proxy", `Esperado: ${proxy.host}`);
      await page.goto("https://ipinfo.io/json", { waitUntil: "networkidle2", timeout: 30000 });
      const ipData = await page.evaluate(() => JSON.parse(document.body.innerText));
      if (ipData.ip !== proxy.host) {
        onStatus("caida", "PROXY_FORA");
        await cleanup();
        return;
      }
      log("proxy_ok", `IP: ${ipData.ip}, País: ${ipData.country}`);
    } else {
      log("verificar_proxy", "Sem proxy — usando IP direto");
    }

    // 4. Scroll antes de criar conta
    log("scroll_inicial", "Scroll de aquecimento 15-25s");
    await page.goto("https://www.instagram.com/", { waitUntil: "networkidle2", timeout: 30000 });
    const scrollTime = 15000 + Math.random() * 10000;
    const start = Date.now();
    while (Date.now() - start < scrollTime) {
      await page.evaluate(() => window.scrollBy(0, 200 + Math.random() * 300));
      await sleep(800 + Math.random() * 1200);
    }

    // 5. Signup
    log("signup", "Abrindo formulário de cadastro");
    await page.goto("https://www.instagram.com/accounts/emailsignup/", { waitUntil: "networkidle2", timeout: 30000 });

    // Mobile pode redirecionar para landing page — clicar em "cadastrar-se"
    const signupForm = await page.$('input[name="fullName"]');
    if (!signupForm) {
      log("signup", "Formulário não apareceu — procurando link de cadastro");
      const signupLink = await page.evaluateHandle(() => {
        const links = [...document.querySelectorAll("a")];
        return links.find((a) =>
          /cadastr|sign.?up|create.?account/i.test(a.textContent) ||
          a.href?.includes("/accounts/emailsignup")
        );
      });
      if (signupLink && signupLink.asElement()) {
        await signupLink.asElement().click();
        await page.waitForNavigation({ waitUntil: "networkidle2", timeout: 15000 }).catch(() => {});
        await sleep(2000);
      }
      const formRetry = await page.$('input[name="fullName"]');
      if (!formRetry) {
        // Tentar URL direta do desktop como fallback
        log("signup", "Tentando URL de signup desktop");
        await page.goto("https://www.instagram.com/accounts/emailsignup/?force_classic_signup=true", { waitUntil: "networkidle2", timeout: 30000 });
        await sleep(2000);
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

    const { nome, sobrenome, full } = randomName();
    const username = randomUsername(nome, sobrenome);
    const password = randomPassword();
    const birthday = randomBirthday();

    // Preencher nome
    const nameInput = await page.$('input[name="fullName"]');
    if (!nameInput) {
      const html = await page.evaluate(() => document.body.innerText.slice(0, 500));
      throw new Error(`Formulário de cadastro não encontrado. Tela: ${html.slice(0, 200)}`);
    }
    await clickCenter(page, 'input[name="fullName"]');
    await humanType(page, full);
    await randomDelay(300, 600);

    // Preencher username
    await clickCenter(page, 'input[name="username"]');
    await humanType(page, username);
    await randomDelay(300, 600);

    // Preencher senha
    await clickCenter(page, 'input[name="password"]');
    await humanType(page, password);
    await randomDelay(300, 600);

    // 6. Portal de e-mail: nova aba
    log("portal_email", "Abrindo portal de e-mail");
    const portalPage = await browser.newPage();
    await portalPage.goto(portalLink, { waitUntil: "networkidle2", timeout: 30000 });

    // Clicar em "Continue to Inbox"
    await randomDelay(1000, 2000);
    try { await clickCenter(portalPage, 'a[href*="inbox"], button:has-text("Continue")'); } catch {}
    await randomDelay(1000, 2000);

    // "Start OTP session"
    try { await clickCenter(portalPage, 'button:has-text("Start OTP"), a:has-text("Start OTP")'); } catch {}
    await randomDelay(1000, 2000);

    // Copiar endereço de e-mail
    const emailEl = await portalPage.$('[data-testid="email-address"], .email-address, [class*="email"]');
    let email = "";
    if (emailEl) {
      email = await portalPage.evaluate((el) => el.textContent?.trim() ?? "", emailEl);
    }
    if (!email) {
      email = await portalPage.evaluate(() => {
        const els = Array.from(document.querySelectorAll("*"));
        for (const el of els) {
          const t = el.textContent?.trim() ?? "";
          if (t.includes("@") && t.includes(".") && t.length < 100) return t;
        }
        return "";
      });
    }
    log("email", email || "(não encontrado)");

    // 7. Preencher e-mail no Instagram
    await page.bringToFront();
    await clickCenter(page, 'input[name="emailOrPhone"]');
    await humanType(page, email);
    await randomDelay(500, 1000);

    // Submit
    try { await clickCenter(page, 'button[type="submit"]'); } catch {}
    await randomDelay(2000, 3000);

    // Birthday
    const monthSel = await page.$('select[title*="Month"], select[name="month"]');
    if (monthSel) {
      await monthSel.select(String(birthday.month));
      const daySel = await page.$('select[title*="Day"], select[name="day"]');
      if (daySel) await daySel.select(String(birthday.day));
      const yearSel = await page.$('select[title*="Year"], select[name="year"]');
      if (yearSel) await yearSel.select(String(birthday.year));
      await randomDelay(500, 1000);
      try { await clickCenter(page, 'button[type="button"]:not([aria-label])'); } catch {}
      await randomDelay(1000, 2000);
    }

    // 8. Aguardar OTP no portal
    log("aguardar_otp", "Esperando código OTP (180s)");
    await portalPage.bringToFront();
    let otp = "";
    const otpDeadline = Date.now() + 180_000;
    while (Date.now() < otpDeadline) {
      await sleep(3000);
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
      await randomDelay(500, 1000);
      try { await clickCenter(page, 'button[type="button"]:has-text("Next"), button[type="submit"]'); } catch {}
    }
    await randomDelay(3000, 5000);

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

    // 9. Conta criada — ler o @
    log("conta_criada", "Lendo @ da conta");
    await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "networkidle2", timeout: 30000 });
    const realUsername = await page.evaluate(() => {
      const input = document.querySelector('input[name="username"]');
      return input?.value ?? "";
    });
    log("username", realUsername || username);
    onStatus("convite", null, perfilId, realUsername || username);

    // Fechar browser para o convite
    try { await browser.close(); } catch {}
    browser = null;
    try { await fecharPerfil(perfilId); } catch {}

    // 10. Esperar botão Continuar (timeout 15 min)
    log("convite", "Aguardando convite do testador (15 min)");
    const continued = await waitContinue(15 * 60 * 1000);
    if (!continued) {
      log("convite_timeout", "Timeout do convite");
      onStatus("caida", "CONVITE_TIMEOUT");
      await cleanup();
      return;
    }

    // Reabrir perfil
    log("retomada", "Reabrindo perfil para aceitar convite");
    const relaunched = await abrirPerfil(perfilId);
    browser = await puppeteer.connect({ browserWSEndpoint: relaunched.ws.puppeteer, defaultViewport: null });
    const pages2 = await browser.pages();
    const page2 = pages2[0] || await browser.newPage();

    // 10. Aceitar convite do testador
    log("aceitar_convite", "Abrindo developers.facebook.com");
    await page2.goto("https://developers.facebook.com", { waitUntil: "networkidle2", timeout: 30000 });
    await randomDelay(2000, 4000);

    // Navegar para Permissões → Apps e sites → Convite
    // decisão: o fluxo exato depende do layout que a Meta mostrar; aqui faz o caminho genérico
    try {
      await clickCenter(page2, 'a[href*="settings"], [role="link"]:has-text("Settings")');
      await randomDelay(1000, 2000);
      await clickCenter(page2, 'a[href*="tester"], [role="link"]:has-text("Tester")');
      await randomDelay(1000, 2000);
      await clickCenter(page2, 'button:has-text("Accept"), button:has-text("Aceitar")');
      await randomDelay(2000, 3000);
    } catch (err) {
      log("convite_aceitar_falha", err.message);
    }

    // 11. Link SaaS: "Continuar com Instagram"
    log("link_saas", "Abrindo link SaaS");
    const saasPage = await browser.newPage();
    await saasPage.goto(linkSaas, { waitUntil: "networkidle2", timeout: 30000 });
    await randomDelay(2000, 3000);

    let profissionalOk = false;
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try {
        // Continuar com Instagram
        await clickCenter(saasPage, 'button:has-text("Continuar com Instagram"), a:has-text("Continuar com Instagram")');
        await randomDelay(2000, 3000);
        // Continuar
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(1000, 2000);
        // Criador de conteúdo
        try { await clickCenter(saasPage, 'button:has-text("Criador"), [role="radio"]:has-text("Criador")'); } catch {}
        await randomDelay(500, 1000);
        // Avançar
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(1000, 2000);
        // Avançar novamente
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(1000, 2000);
        // Blog pessoal
        try { await clickCenter(saasPage, '[role="option"]:has-text("Blog pessoal"), button:has-text("Blog pessoal")'); } catch {}
        await randomDelay(500, 1000);
        // Avançar
        try { await clickCenter(saasPage, 'button:has-text("Avançar"), button:has-text("Next")'); } catch {}
        await randomDelay(1000, 2000);
        // Continuar
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(1000, 2000);
        // Concluir
        try { await clickCenter(saasPage, 'button:has-text("Concluir"), button:has-text("Done")'); } catch {}
        await randomDelay(2000, 3000);
        // Continuar final
        try { await clickCenter(saasPage, 'button:has-text("Continuar"), button:has-text("Continue")'); } catch {}
        await randomDelay(1000, 2000);
        // Salvar
        try { await clickCenter(saasPage, 'button:has-text("Salvar"), button:has-text("Save")'); } catch {}

        profissionalOk = true;
        break;
      } catch {
        log("profissional_tentativa", `Tentativa ${tentativa + 1} falhou, voltando`);
        if (tentativa >= 3) break;
        await randomDelay(2000, 4000);
      }
    }

    if (!profissionalOk) {
      log("profissional_falhou", "Não conseguiu completar o fluxo profissional após 4 tentativas");
      onStatus("caida", "PROFISSIONAL_FALHOU");
      await cleanup();
      return;
    }
    onStatus("conectando");

    // 13. Link Suite: Aceitar
    log("link_suite", "Abrindo link Suite");
    const suitePage = await browser.newPage();
    await suitePage.goto(linkSuite, { waitUntil: "networkidle2", timeout: 30000 });
    await randomDelay(2000, 3000);

    try { await clickCenter(suitePage, 'button:has-text("Aceitar"), button:has-text("Accept")'); } catch {}
    await randomDelay(1000, 2000);
    // Bloquear popup
    try { await clickCenter(suitePage, 'button:has-text("Bloquear"), button:has-text("Block")'); } catch {}
    await randomDelay(1000, 2000);
    // Fechar popup do Business Suite
    try { await clickCenter(suitePage, '[aria-label="Close"], [aria-label="Fechar"], button:has-text("×")'); } catch {}
    await randomDelay(1000, 2000);

    // 14. Upload de story
    log("upload_story", "Create story + upload");
    try { await clickCenter(suitePage, 'button:has-text("Create story"), a:has-text("Create story"), button:has-text("Criar story")'); } catch {}
    await randomDelay(2000, 3000);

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
    await randomDelay(3000, 5000);

    // 15. Sticker de link
    log("sticker_link", "Adicionando sticker de link");
    try {
      await clickCenter(suitePage, 'button:has-text("Edit"), button:has-text("Editar")');
      await randomDelay(1000, 2000);
      await clickCenter(suitePage, 'button:has-text("More stickers"), button:has-text("Mais adesivos")');
      await randomDelay(1000, 2000);
      await clickCenter(suitePage, 'button:has-text("Link")');
      await randomDelay(1000, 2000);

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
      await randomDelay(500, 1000);
      await clickCenter(suitePage, 'button:has-text("Apply"), button:has-text("Aplicar")');
      await randomDelay(3000, 5000);
    } catch (err) {
      log("sticker_falha", err.message);
    }

    // Share
    try { await clickCenter(suitePage, 'button:has-text("Share"), button:has-text("Compartilhar")'); } catch {}
    await randomDelay(5000, 8000);
    log("story_postado", "Story compartilhado");

    // 16. Instagram: Editar perfil → switch de arquivo
    log("editar_perfil", "Configurando perfil");
    await suitePage.close();
    const igPage = (await browser.pages())[0] || await browser.newPage();
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "networkidle2", timeout: 30000 });
    await randomDelay(1000, 2000);

    // Arquivar e baixar — alternar o switch duas vezes
    try {
      const switches = await igPage.$$('input[type="checkbox"], [role="switch"]');
      for (const sw of switches) {
        await sw.click();
        await randomDelay(500, 1000);
        await sw.click();
        await randomDelay(500, 1000);
      }
    } catch {}

    // 17. Destaque
    if (nomeDestaque) {
      log("destaque", `Criando destaque: ${nomeDestaque}`);
      await igPage.goto("https://www.instagram.com/" + (realUsername || username) + "/", {
        waitUntil: "networkidle2", timeout: 30000,
      });
      await randomDelay(2000, 3000);

      try {
        await clickCenter(igPage, 'button:has-text("+ Novo"), button:has-text("New"), [aria-label*="highlight"]');
        await randomDelay(1000, 2000);

        const nameInput = await igPage.$('input[placeholder*="nome"], input[placeholder*="Name"]');
        if (nameInput) {
          await nameInput.click();
          await humanType(igPage, nomeDestaque);
        }
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(1000, 2000);
        // Selecionar o story
        const storyItem = await igPage.$('[role="checkbox"], [role="option"], img[alt*="story"]');
        if (storyItem) await storyItem.click();
        await randomDelay(500, 1000);
        await clickCenter(igPage, 'button:has-text("Avançar"), button:has-text("Next")');
        await randomDelay(1000, 2000);
        await clickCenter(igPage, 'button:has-text("Concluir"), button:has-text("Done")');
        await randomDelay(2000, 3000);
      } catch (err) {
        log("destaque_falha", err.message);
      }
    }

    // 18. Foto de perfil + bio
    log("foto_bio", "Foto de perfil e bio");
    await igPage.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "networkidle2", timeout: 30000 });
    await randomDelay(1000, 2000);

    const perfilFile = await pickMedia(mediaDirs.perfil);
    if (perfilFile) {
      const avatarInput = await igPage.$('input[type="file"][accept*="image"]');
      if (avatarInput) {
        await avatarInput.evaluate((el) => { el.style.display = "block"; });
        await avatarInput.setInputFiles(perfilFile);
        log("foto_upload", perfilFile);
        await randomDelay(3000, 5000);
      }
    }

    if (bio) {
      const bioField = await igPage.$('textarea[name="biography"], textarea[id*="bio"]');
      if (bioField) {
        await bioField.click({ clickCount: 3 });
        await humanType(igPage, bio);
        await randomDelay(500, 1000);
      }
    }

    try { await clickCenter(igPage, 'button:has-text("Salvar"), button[type="submit"]'); } catch {}
    await randomDelay(2000, 3000);

    // 19. Exportar sessão (cookies)
    log("sessao", "Exportando cookies");
    try {
      const cookies = await igPage.cookies();
      const { writeFile, mkdir } = await import("fs/promises");
      await mkdir(sessaoDir, { recursive: true });
      const sessaoPath = join(sessaoDir, `${jobId}.json`);
      await writeFile(sessaoPath, JSON.stringify(cookies, null, 2), { mode: 0o600 });
      log("sessao_ok", sessaoPath);
      onStatus("conectada");
    } catch (err) {
      log("sessao_falha", err.message);
      onStatus("caida", "SESSAO_NAO_EXPORTADA");
    }

    // 20. Cleanup
    await cleanup();
    log("fim", "Fluxo completo");
  } catch (err) {
    log("erro_fatal", err.message);
    onStatus("caida", err.message.slice(0, 200));
    await cleanup();
  }
}

// Pega o próximo arquivo não usado da pasta de mídias, por ordem alfabética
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
