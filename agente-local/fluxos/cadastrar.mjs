/**
 * fluxos/cadastrar.mjs — Cadastro de conta Instagram via patchright.
 *
 * Passos: home → signup → email → nome → usuario → senha → nascimento → submit → captcha → otp → boas_vindas
 * Digitação 40–140 ms por char, pausa 1.5–4 s entre campos, mouse move antes do submit.
 */
import { esperarSeletor, esperarTexto, digitarComAtraso, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { resolverCaptcha } from "../lib/captcha.mjs";
import { obterOtpEmail } from "../lib/email.mjs";
import { obterOtpSms, comprarNumero, cancelarNumero } from "../lib/sms.mjs";
import { log } from "../sync.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const PASTA_TELAS = path.join(PASTA, "..", "telas");

const PAUSA_MIN = 1500;
const PAUSA_MAX = 4000;
const MAX_TENTATIVAS_USUARIO = 5;

function pausa() {
  return new Promise((r) => setTimeout(r, PAUSA_MIN + Math.random() * (PAUSA_MAX - PAUSA_MIN)));
}

function gerarUsuario() {
  const len = 8 + Math.floor(Math.random() * 11);
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789_.";
  const alfanum = "abcdefghijklmnopqrstuvwxyz0123456789";
  let u = alfanum[Math.floor(Math.random() * alfanum.length)];
  for (let i = 1; i < len - 1; i++) {
    u += chars[Math.floor(Math.random() * chars.length)];
  }
  u += alfanum[Math.floor(Math.random() * alfanum.length)];
  return u;
}

function gerarSenha() {
  return crypto.randomBytes(12).toString("base64url").slice(0, 16) + "Aa1!";
}

function gerarNascimento() {
  const ano = 1988 + Math.floor(Math.random() * 15);
  const mes = 1 + Math.floor(Math.random() * 12);
  const dia = 1 + Math.floor(Math.random() * 28);
  return { ano, mes, dia };
}

async function moverMouse(page) {
  const vp = page.viewportSize();
  const x = 50 + Math.floor(Math.random() * (vp.width - 100));
  const y = 50 + Math.floor(Math.random() * (vp.height - 100));
  await page.mouse.move(x, y, { steps: 5 });
}

async function scrollAleatorio(page) {
  await page.mouse.wheel(0, 100 + Math.floor(Math.random() * 200));
  await new Promise((r) => setTimeout(r, 300 + Math.random() * 500));
}

function gravarTelaDesconhecida(page, passo, texto) {
  try {
    mkdirSync(PASTA_TELAS, { recursive: true });
    const nome = `desconhecida_${passo}_${Date.now()}.txt`;
    writeFileSync(path.join(PASTA_TELAS, nome), `URL: ${page.url()}\n\n${texto.slice(0, 5000)}`);
    log(`[cadastrar] tela desconhecida gravada: ${nome}`);
  } catch {
    // sem disco ou permissão
  }
}

export async function cadastrar(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const emailBase = payload.email_base;
  const emailDomain = payload.email_domain;
  const useSms = payload.use_sms ?? false;
  const nome = payload.nome ?? "User " + crypto.randomBytes(3).toString("hex");

  // ── home ──────────────────────────────────────────────────
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await ev("home");
  await pausa();

  // ── signup ────────────────────────────────────────────────
  // decisão: o botão de cadastro pode ser "Sign up" ou "Cadastre-se"
  let signupBtn = null;
  try {
    signupBtn = await page.waitForSelector('a[href*="/accounts/emailsignup"]', { timeout: 10_000 });
  } catch {
    // tentar alternativa
    try {
      signupBtn = await page.waitForSelector('text="Sign up"', { timeout: 5_000 });
    } catch {
      signupBtn = await page.waitForSelector('text="Cadastre-se"', { timeout: 5_000 });
    }
  }
  await moverMouse(page);
  await signupBtn.click();
  await page.waitForLoadState("domcontentloaded", { timeout: 15_000 });
  await ev("signup");
  await pausa();

  // ── email ─────────────────────────────────────────────────
  const emailTag = crypto.randomBytes(4).toString("hex");
  const email = emailBase ? `${emailBase}+${emailTag}@${emailDomain}` : `${emailTag}@${emailDomain}`;

  // decisão: seletor do campo de e-mail
  const emailInput = await esperarSeletor(page, 'input[name="emailOrPhone"]');
  await moverMouse(page);
  await digitarComAtraso(page, 'input[name="emailOrPhone"]', useSms ? "" : email);
  await ev("email");
  await pausa();

  // ── nome ──────────────────────────────────────────────────
  const nomeInput = await esperarSeletor(page, 'input[name="fullName"]');
  await digitarComAtraso(page, 'input[name="fullName"]', nome);
  await ev("nome");
  await pausa();

  // ── usuario ───────────────────────────────────────────────
  let usuario = null;
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS_USUARIO; tentativa++) {
    usuario = payload.usuario ?? gerarUsuario();
    const userInput = await esperarSeletor(page, 'input[name="username"]');
    await userInput.fill("");
    await digitarComAtraso(page, 'input[name="username"]', usuario);
    await pausa();

    // verificar se deu CADASTRO_USUARIO_OCUPADO
    const bodyText = await page.evaluate(() => document.body?.innerText ?? "");
    if (
      bodyText.includes("isn't available") ||
      bodyText.includes("não está disponível") ||
      bodyText.includes("already taken")
    ) {
      log(`[cadastrar] usuário "${usuario}" ocupado, tentativa ${tentativa + 1}/${MAX_TENTATIVAS_USUARIO}`);
      payload.usuario = null;
      continue;
    }
    break;
  }
  await ev("usuario");

  // ── senha ─────────────────────────────────────────────────
  const senha = payload.senha ?? gerarSenha();
  await digitarComAtraso(page, 'input[name="password"]', senha);
  await ev("senha");
  await pausa();

  // ── nascimento ────────────────────────────────────────────
  const nasc = gerarNascimento();

  // decisão: o IG pode pedir nascimento antes ou depois do submit
  try {
    await page.waitForSelector('select[title*="Month"], select[title*="Mês"]', { timeout: 5_000 });

    // selects de mês, dia, ano
    const mesSelect = await page.waitForSelector('select[title*="Month"], select[title*="Mês"]', { timeout: 3_000 });
    await mesSelect.selectOption({ index: nasc.mes });

    const diaSelect = await page.waitForSelector('select[title*="Day"], select[title*="Dia"]', { timeout: 3_000 });
    await diaSelect.selectOption(String(nasc.dia));

    const anoSelect = await page.waitForSelector('select[title*="Year"], select[title*="Ano"]', { timeout: 3_000 });
    await anoSelect.selectOption(String(nasc.ano));

    await ev("nascimento");
    await pausa();
  } catch {
    // nascimento pode aparecer depois
    log("[cadastrar] nascimento não encontrado agora, tentando após submit");
  }

  // ── submit ────────────────────────────────────────────────
  await moverMouse(page);
  await scrollAleatorio(page);
  await pausa();

  // decisão: botão de submit pode ser "Sign up" ou "Cadastre-se" ou type=submit
  let submitBtn = null;
  try {
    submitBtn = await page.waitForSelector('button[type="submit"]', { timeout: 5_000 });
  } catch {
    submitBtn = await page.waitForSelector('button:has-text("Sign up"), button:has-text("Cadastre-se")', { timeout: 5_000 });
  }
  await submitBtn.click();
  await ev("submit");

  // esperar próxima tela (nascimento ou captcha ou OTP)
  await new Promise((r) => setTimeout(r, 3_000));

  // nascimento pós-submit
  try {
    const mesPost = await page.waitForSelector('select[title*="Month"], select[title*="Mês"]', { timeout: 5_000 });
    if (mesPost) {
      await mesPost.selectOption({ index: nasc.mes });
      const diaPost = await page.waitForSelector('select[title*="Day"], select[title*="Dia"]', { timeout: 3_000 });
      await diaPost.selectOption(String(nasc.dia));
      const anoPost = await page.waitForSelector('select[title*="Year"], select[title*="Ano"]', { timeout: 3_000 });
      await anoPost.selectOption(String(nasc.ano));
      await ev("nascimento");
      await pausa();

      // botão Next/Avançar
      try {
        const nextBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Avançar")', { timeout: 5_000 });
        await nextBtn.click();
        await new Promise((r) => setTimeout(r, 3_000));
      } catch {
        // sem botão next = auto-avança
      }
    }
  } catch {
    // nascimento já foi preenchido antes
  }

  // ── captcha ───────────────────────────────────────────────
  let captchaResolvido = false;
  try {
    const arkose = await page.waitForSelector('iframe[src*="funcaptcha"], iframe[src*="arkoselabs"]', { timeout: 8_000 });
    if (arkose) {
      await ev("captcha_detectado");
      log("[cadastrar] captcha Arkose detectado");

      const sitekey = await page.evaluate(() => {
        const iframe = document.querySelector('iframe[src*="funcaptcha"], iframe[src*="arkoselabs"]');
        if (!iframe) return null;
        const url = new URL(iframe.src);
        return url.searchParams.get("pkey") || url.searchParams.get("public_key") || null;
      });

      if (sitekey) {
        const token = await resolverCaptcha({
          tipo: "funcaptcha",
          sitekey,
          url: page.url(),
          timeout: 120_000,
        });

        if (token) {
          await page.evaluate((t) => {
            const el = document.querySelector("#fc-token, input[name='fc-token']");
            if (el) el.value = t;
            if (window.parent && window.parent.postMessage) {
              window.parent.postMessage(JSON.stringify({ event_id: "challenge-complete", payload: { sessionToken: t } }), "*");
            }
          }, token);
          captchaResolvido = true;
          await ev("captcha_resolvido");
          await new Promise((r) => setTimeout(r, 3_000));
        }
      }

      if (!captchaResolvido) {
        await ev("captcha_falhou");
        return {
          ok: false,
          status: "aguardando_humano",
          erro: "CAPTCHA_MANUAL",
          usuario,
          senha,
          email,
        };
      }
    }
  } catch {
    // sem captcha — segue
  }

  // ── otp ───────────────────────────────────────────────────
  let otpNumero = null;
  try {
    // verificar se pediu código de confirmação
    const bodyAfterSubmit = await page.evaluate(() => document.body?.innerText ?? "");
    if (
      bodyAfterSubmit.includes("confirmation code") ||
      bodyAfterSubmit.includes("código de confirmação") ||
      bodyAfterSubmit.includes("Enter the code")
    ) {
      await ev("otp_pedido");
      let codigo = null;

      if (useSms) {
        const num = await comprarNumero();
        otpNumero = num;
        codigo = await obterOtpSms(num.id, 180_000);
        if (!codigo) {
          await cancelarNumero(num.id);
          throw new Error("OTP_SMS_TIMEOUT");
        }
      } else {
        codigo = await obterOtpEmail({ email, timeout: 180_000 });
        if (!codigo) throw new Error("OTP_EMAIL_TIMEOUT");
      }

      // preencher código
      const otpInput = await esperarSeletor(page, 'input[name="email_confirmation_code"], input[name="confirmationCode"], input[aria-label*="code"], input[aria-label*="código"]');
      await digitarComAtraso(page, otpInput.toString(), codigo);
      await pausa();

      // confirmar
      try {
        const confirmBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Confirm"), button:has-text("Avançar"), button:has-text("Confirmar")', { timeout: 5_000 });
        await confirmBtn.click();
      } catch {
        await page.keyboard.press("Enter");
      }
      await ev("otp_confirmado");
      await new Promise((r) => setTimeout(r, 3_000));
    }
  } catch (e) {
    if (otpNumero) await cancelarNumero(otpNumero.id).catch(() => {});
    if (e.message === "OTP_SMS_TIMEOUT" || e.message === "OTP_EMAIL_TIMEOUT") {
      return { ok: false, status: "falha", erro: e.message, usuario, senha, email };
    }
    throw e;
  }

  // ── boas_vindas / detecção de tela ────────────────────────
  await new Promise((r) => setTimeout(r, 3_000));
  const urlFinal = page.url();
  const textoFinal = await page.evaluate(() => document.body?.innerText ?? "");

  if (
    urlFinal.includes("/challenge/") ||
    textoFinal.includes("Suspicious") ||
    textoFinal.includes("suspicious")
  ) {
    await ev("challenge_bloqueio");
    return { ok: false, status: "falha", erro: "ALERTA_ROBO", usuario, senha, email };
  }

  if (
    urlFinal.includes("instagram.com") &&
    !urlFinal.includes("/accounts/") &&
    !urlFinal.includes("/challenge/")
  ) {
    await ev("boas_vindas");
    log(`[cadastrar] conta criada: ${usuario}`);
    return { ok: true, status: "done", usuario, senha, email, nome };
  }

  // tela desconhecida
  gravarTelaDesconhecida(page, "pos_cadastro", textoFinal);
  await ev("tela_desconhecida");
  return { ok: false, status: "falha", erro: "TELA_DESCONHECIDA", usuario, senha, email };
}
