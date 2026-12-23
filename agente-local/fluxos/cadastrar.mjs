/**
 * fluxos/cadastrar.mjs — Cadastro de conta Instagram via patchright + portal Gmail (v3).
 *
 * Ordem fixa (telas/cadastro.md):
 * home → signup → senha → nascimento → usuario → nome → checar_email_vazio →
 * portal_abrir → portal_codigo → portal_sessao → gmail → email → enviar →
 * [captcha] → portal_email → codigo → boas_vindas
 *
 * Portal por DOM na segunda aba. Nenhum fetch HTTP.
 * Digitação 40–140 ms por char, pausa 1.5–4 s entre campos.
 */
import { esperarSeletor, digitarComAtraso, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { resolverCaptcha } from "../lib/captcha.mjs";
import { abrirPortal, iniciarSessao, esperarCodigoConfirmacao, validarCodigo } from "../lib/portal.mjs";
import { log } from "../sync.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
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

// decisão: nomes femininos do arquivo local
let _nomes = null;
function carregarNomes() {
  if (_nomes) return _nomes;
  try {
    const arq = path.join(PASTA, "..", "dados", "nomes-femininos.txt");
    _nomes = readFileSync(arq, "utf8").split("\n").map((n) => n.trim()).filter(Boolean);
  } catch {
    _nomes = ["maria", "ana", "julia", "laura", "sofia"];
  }
  return _nomes;
}

function escolher(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function gerarUsuario() {
  const nomes = carregarNomes();
  const nome = escolher(nomes);
  const sobrenome = escolher(nomes);
  if (nome === sobrenome) return gerarUsuario();
  const sep = Math.random() > 0.5 ? "." : "_";
  const num = String(Math.floor(Math.random() * 999)).padStart(1, "0");
  let u = `${nome}${sep}${sobrenome}${num}`;
  if (u.length < 8) u += String(Math.floor(Math.random() * 9999)).padStart(3, "0");
  if (u.length > 18) u = u.slice(0, 18);
  // decisão: sem ponto/underscore nas pontas
  u = u.replace(/^[._]+/, "").replace(/[._]+$/, "");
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
  } catch { /* sem disco ou permissão */ }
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

  const valCodigo = validarCodigo(portalCodigo);
  if (!valCodigo.ok) {
    return { ok: false, status: "falha", erro: valCodigo.erro };
  }

  // ── 1. Home ──────────────────────────────────────────────
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await ev("home");
  await pausa();

  // ── 2. Signup ────────────────────────────────────────────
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

  // ── 3. Senha ─────────────────────────────────────────────
  const senha = payload.senha ?? gerarSenha();
  try {
    await digitarComAtraso(page, 'input[name="password"]', senha);
    await ev("senha");
    await pausa();
  } catch {
    log("[cadastrar] campo password não encontrado ainda");
  }

  // ── 4. Nascimento ────────────────────────────────────────
  const nasc = gerarNascimento();
  try {
    const mesSelect = await page.waitForSelector('select[title*="Month"], select[title*="Mês"]', { timeout: 5_000 });
    if (mesSelect) {
      await mesSelect.selectOption({ index: nasc.mes });
      const diaSelect = await page.waitForSelector('select[title*="Day"], select[title*="Dia"]', { timeout: 3_000 });
      await diaSelect.selectOption(String(nasc.dia));
      const anoSelect = await page.waitForSelector('select[title*="Year"], select[title*="Ano"]', { timeout: 3_000 });
      await anoSelect.selectOption(String(nasc.ano));
      await ev("nascimento");
      await pausa();

      try {
        const nextBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Avançar")', { timeout: 5_000 });
        await nextBtn.click();
        await new Promise((r) => setTimeout(r, 3_000));
      } catch { /* auto-avança */ }
    }
  } catch { /* nascimento pode não estar visível ainda */ }

  // ── 5. Usuário ───────────────────────────────────────────
  let usuario = null;
  let usuarioOk = false;
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS_USUARIO; tentativa++) {
    usuario = payload.usuario ?? gerarUsuario();
    try {
      const userInput = await page.waitForSelector('input[name="username"]', { timeout: 10_000 });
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
      usuarioOk = true;
    } catch {
      log("[cadastrar] campo username não encontrado");
    }
    break;
  }
  if (!usuarioOk) {
    return { ok: false, status: "falha", erro: "CADASTRO_USUARIO_OCUPADO" };
  }
  await ev("usuario");

  // ── 6. Nome ──────────────────────────────────────────────
  try {
    const nomeEl = await page.waitForSelector('input[name="fullName"]', { timeout: 5_000 });
    if (nomeEl) {
      await digitarComAtraso(page, 'input[name="fullName"]', nome);
      await ev("nome");
      await pausa();
    }
  } catch {
    // decisão: campo nome pode não existir em certos fluxos
  }

  // ── 7. Checar email vazio ────────────────────────────────
  try {
    const emailInput = await page.waitForSelector('input[name="emailOrPhone"]', { timeout: 10_000 });
    if (emailInput) {
      const emailValue = await emailInput.inputValue();
      if (emailValue !== "") {
        log(`[cadastrar] campo email não está vazio: "${emailValue}"`);
        return { ok: false, status: "falha", erro: "CADASTRO_EMAIL_PREENCHIDO" };
      }
      await ev("checar_email_vazio");
    }
  } catch {
    log("[cadastrar] campo emailOrPhone não encontrado");
  }

  // ── 8. Portal: abrir segunda aba ─────────────────────────
  const context = page.context();
  const abaPortal = await abrirPortal(context, portalUrl);
  await ev("portal_abrir");

  // ── 9. Portal: digitar código e iniciar sessão ───────────
  const sessao = await iniciarSessao(abaPortal, portalCodigo);
  await ev("portal_codigo");

  if (!sessao.ok) {
    await abaPortal.close().catch(() => {});
    if (sessao.aguardando) {
      return { ok: false, status: "aguardando_humano", aguardando: sessao.aguardando, erro: "PORTAL_SESSAO_FALHOU", usuario, senha };
    }
    return { ok: false, status: "falha", erro: sessao.erro ?? "PORTAL_SESSAO_FALHOU", usuario, senha };
  }

  const email = sessao.email;
  await ev("portal_sessao");
  log(`[cadastrar] portal sessão ok, gmail: ${email}`);

  // ── 10. Volta para Instagram, digita email ───────────────
  await page.bringToFront();
  await moverMouse(page);

  // decisão: keyboard com atraso, não fill()
  const emailField = await page.waitForSelector('input[name="emailOrPhone"]', { timeout: 10_000 });
  await emailField.click();
  for (const char of email) {
    await page.keyboard.type(char, { delay: 40 + Math.random() * 100 });
  }
  await ev("email");
  await pausa();

  // ── 11. Enviar ───────────────────────────────────────────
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
  await ev("enviar");
  await new Promise((r) => setTimeout(r, 3_000));

  // ── 12. Captcha (condicional) ────────────────────────────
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
        const captchaResult = await resolverCaptcha({ tipo: "funcaptcha", sitekey, url: page.url(), timeout: 120_000 });

        if (captchaResult.token) {
          await page.evaluate((t) => {
            const el = document.querySelector("#fc-token, input[name='fc-token']");
            if (el) el.value = t;
            if (window.parent?.postMessage) {
              window.parent.postMessage(JSON.stringify({ event_id: "challenge-complete", payload: { sessionToken: t } }), "*");
            }
          }, captchaResult.token);
          await ev("captcha_resolvido");
          await new Promise((r) => setTimeout(r, 3_000));
        } else if (captchaResult.manual) {
          await ev("captcha_manual");
          return {
            ok: false, status: "aguardando_humano", aguardando: "captcha",
            erro: "CAPTCHA_MANUAL", usuario, senha, email,
          };
        } else {
          await ev("captcha_falhou");
          await abaPortal.close().catch(() => {});
          return { ok: false, status: "falha", erro: "CAPTCHA_FALHOU", usuario, senha, email };
        }
      }
    }
  } catch { /* sem captcha — segue */ }

  // ── 13. Portal: esperar código de confirmação ────────────
  const bodyAfterSubmit = await page.evaluate(() => document.body?.innerText ?? "");
  if (
    bodyAfterSubmit.includes("confirmation code") ||
    bodyAfterSubmit.includes("código de confirmação") ||
    bodyAfterSubmit.includes("Enter the code") ||
    bodyAfterSubmit.includes("enter the code")
  ) {
    await ev("otp_pedido");

    await abaPortal.bringToFront();
    const codigo = await esperarCodigoConfirmacao(abaPortal, 90_000);

    if (!codigo) {
      await abaPortal.close().catch(() => {});
      return {
        ok: false, status: "aguardando_humano", aguardando: "codigo_confirmacao",
        erro: "OTP_PORTAL_TIMEOUT", usuario, senha, email,
      };
    }

    // ── 14. Volta para Instagram, cola o código ──────────────
    await page.bringToFront();

    const otpInput = await esperarSeletor(page, 'input[name="email_confirmation_code"], input[name="confirmationCode"], input[aria-label*="code"], input[aria-label*="código"]');
    if (otpInput) {
      await otpInput.click();
      for (const char of codigo) {
        await page.keyboard.type(char, { delay: 40 + Math.random() * 100 });
      }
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

  // ── 15. Fechar aba do portal ─────────────────────────────
  await abaPortal.close().catch(() => {});

  // ── 16. Detecção de tela final ───────────────────────────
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

  // ── 17. Boas-vindas ─────────────────────────────────────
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
