/**
 * fluxos/cadastrar.mjs — Cadastro de conta Instagram via patchright + portal Gmail.
 *
 * Fluxo real: senha → nascimento → usuário → nome → portal (código→sessão→gmail)
 *           → preenche email → submit → OTP pelo portal → captcha (se aparecer) → boas-vindas
 *
 * Digitação 40–140 ms por char, pausa 1.5–4 s entre campos.
 */
import { esperarSeletor, digitarComAtraso, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { resolverCaptcha } from "../lib/captcha.mjs";
import { iniciarSessao, esperarCodigoConfirmacao } from "../lib/portal.mjs";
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

  const portalUrl = payload.portal_url;
  const portalCodigo = payload.portal_codigo;
  const nome = payload.nome ?? "User " + crypto.randomBytes(3).toString("hex");

  if (!portalUrl || !portalCodigo) {
    return { ok: false, status: "falha", erro: "PORTAL_NAO_CONFIGURADO" };
  }

  // ── 1. Portal: iniciar sessão e obter Gmail ──────────────
  const sessao = await iniciarSessao(portalUrl, portalCodigo);
  if (!sessao) {
    return { ok: false, status: "falha", erro: "PORTAL_SESSAO_FALHOU" };
  }
  const email = sessao.email;
  await ev("portal_sessao");
  log(`[cadastrar] portal sessão ok, gmail: ${email}`);

  // ── 2. Home ──────────────────────────────────────────────
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await ev("home");
  await pausa();

  // ── 3. Signup ────────────────────────────────────────────
  let signupBtn = null;
  try {
    signupBtn = await page.waitForSelector('a[href*="/accounts/emailsignup"]', { timeout: 10_000 });
  } catch {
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

  // ── 4. Senha ─────────────────────────────────────────────
  const senha = payload.senha ?? gerarSenha();
  const senhaInput = await esperarSeletor(page, 'input[name="password"]');
  if (senhaInput) {
    await digitarComAtraso(page, 'input[name="password"]', senha);
    await ev("senha");
    await pausa();
  }

  // ── 5. Nascimento (pode aparecer aqui ou depois do submit) ──
  const nasc = gerarNascimento();
  let nascimentoPreenchido = false;
  try {
    const mesSelect = await page.waitForSelector('select[title*="Month"], select[title*="Mês"]', { timeout: 5_000 });
    if (mesSelect) {
      await mesSelect.selectOption({ index: nasc.mes });
      const diaSelect = await page.waitForSelector('select[title*="Day"], select[title*="Dia"]', { timeout: 3_000 });
      await diaSelect.selectOption(String(nasc.dia));
      const anoSelect = await page.waitForSelector('select[title*="Year"], select[title*="Ano"]', { timeout: 3_000 });
      await anoSelect.selectOption(String(nasc.ano));
      nascimentoPreenchido = true;
      await ev("nascimento");
      await pausa();

      try {
        const nextBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Avançar")', { timeout: 5_000 });
        await nextBtn.click();
        await new Promise((r) => setTimeout(r, 3_000));
      } catch {
        // auto-avança
      }
    }
  } catch {
    // nascimento pode aparecer depois
  }

  // ── 6. Usuário ───────────────────────────────────────────
  let usuario = null;
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS_USUARIO; tentativa++) {
    usuario = payload.usuario ?? gerarUsuario();
    const userInput = await esperarSeletor(page, 'input[name="username"]');
    if (userInput) {
      await userInput.fill("");
      await digitarComAtraso(page, 'input[name="username"]', usuario);
      await pausa();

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
    }
    break;
  }
  await ev("usuario");

  // ── 7. Nome ──────────────────────────────────────────────
  const nomeInput = await esperarSeletor(page, 'input[name="fullName"]');
  if (nomeInput) {
    await digitarComAtraso(page, 'input[name="fullName"]', nome);
    await ev("nome");
    await pausa();
  }

  // ── 8. Email (do portal) ─────────────────────────────────
  const emailInput = await esperarSeletor(page, 'input[name="emailOrPhone"]');
  if (emailInput) {
    await moverMouse(page);
    await digitarComAtraso(page, 'input[name="emailOrPhone"]', email);
    await ev("email");
    await pausa();
  }

  // ── 9. Submit ────────────────────────────────────────────
  await moverMouse(page);
  await scrollAleatorio(page);
  await pausa();

  let submitBtn = null;
  try {
    submitBtn = await page.waitForSelector('button[type="submit"]', { timeout: 5_000 });
  } catch {
    submitBtn = await page.waitForSelector('button:has-text("Sign up"), button:has-text("Cadastre-se")', { timeout: 5_000 });
  }
  await submitBtn.click();
  await ev("submit");
  await new Promise((r) => setTimeout(r, 3_000));

  // ── 10. Nascimento pós-submit (se não preencheu antes) ───
  if (!nascimentoPreenchido) {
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

        try {
          const nextBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Avançar")', { timeout: 5_000 });
          await nextBtn.click();
          await new Promise((r) => setTimeout(r, 3_000));
        } catch {
          // auto-avança
        }
      }
    } catch {
      // sem nascimento pós-submit
    }
  }

  // ── 11. Captcha ──────────────────────────────────────────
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
        const captchaResult = await resolverCaptcha({
          tipo: "funcaptcha",
          sitekey,
          url: page.url(),
          timeout: 120_000,
        });

        if (captchaResult.token) {
          await page.evaluate((t) => {
            const el = document.querySelector("#fc-token, input[name='fc-token']");
            if (el) el.value = t;
            if (window.parent && window.parent.postMessage) {
              window.parent.postMessage(JSON.stringify({ event_id: "challenge-complete", payload: { sessionToken: t } }), "*");
            }
          }, captchaResult.token);
          await ev("captcha_resolvido");
          await new Promise((r) => setTimeout(r, 3_000));
        } else if (captchaResult.manual) {
          await ev("captcha_manual");
          return {
            ok: false,
            status: "aguardando_humano",
            aguardando: "captcha",
            erro: "CAPTCHA_MANUAL",
            usuario,
            senha,
            email,
          };
        } else {
          await ev("captcha_falhou");
          return { ok: false, status: "falha", erro: "CAPTCHA_FALHOU", usuario, senha, email };
        }
      }
    }
  } catch {
    // sem captcha — segue
  }

  // ── 12. OTP pelo portal ──────────────────────────────────
  try {
    const bodyAfterSubmit = await page.evaluate(() => document.body?.innerText ?? "");
    if (
      bodyAfterSubmit.includes("confirmation code") ||
      bodyAfterSubmit.includes("código de confirmação") ||
      bodyAfterSubmit.includes("Enter the code")
    ) {
      await ev("otp_pedido");

      const codigo = await esperarCodigoConfirmacao(portalUrl, sessao.session_id, 180_000);
      if (!codigo) {
        return { ok: false, status: "falha", erro: "OTP_PORTAL_TIMEOUT", usuario, senha, email };
      }

      const otpInput = await esperarSeletor(page, 'input[name="email_confirmation_code"], input[name="confirmationCode"], input[aria-label*="code"], input[aria-label*="código"]');
      if (otpInput) {
        await digitarComAtraso(page, otpInput.toString(), codigo);
        await pausa();

        try {
          const confirmBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Confirm"), button:has-text("Avançar"), button:has-text("Confirmar")', { timeout: 5_000 });
          await confirmBtn.click();
        } catch {
          await page.keyboard.press("Enter");
        }
        await ev("otp_confirmado");
        await new Promise((r) => setTimeout(r, 3_000));
      }
    }
  } catch (e) {
    return { ok: false, status: "falha", erro: `OTP_ERRO: ${e.message}`, usuario, senha, email };
  }

  // ── 13. Detecção de tela final ───────────────────────────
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

  // ── 14. Boas-vindas ─────────────────────────────────────
  if (
    urlFinal.includes("instagram.com") &&
    !urlFinal.includes("/accounts/") &&
    !urlFinal.includes("/challenge/")
  ) {
    await ev("boas_vindas");
    log(`[cadastrar] conta criada: ${usuario}`);
    return { ok: true, status: "done", usuario, senha, email, nome };
  }

  gravarTelaDesconhecida(page, "pos_cadastro", textoFinal);
  await ev("tela_desconhecida");
  return { ok: false, status: "falha", erro: "TELA_DESCONHECIDA", usuario, senha, email };
}
