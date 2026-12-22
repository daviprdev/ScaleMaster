/**
 * fluxos/conectar.mjs — Aceita o link mágico e faz o OAuth com o SaaS.
 *
 * Abre link_add na sessão logada, loga se cair no login,
 * clica "Permitir", espera a página de confirmação, 90s de teto.
 * Recusa → OAUTH_RECUSADO. Link inválido → OAUTH_LINK_INVALIDO.
 */
import { esperarSeletor, esperarTexto, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";

const OPERADOR_TIMEOUT = 90_000;

export async function conectar(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const { link_add, senha, usuario } = payload;
  if (!link_add) {
    return { ok: false, erro: "OAUTH_LINK_INVALIDO" };
  }

  // ── navegar para o link mágico ────────────────────────────
  await page.goto(link_add, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await ev("conectar_link");
  await sleep(3000);

  const url = page.url();

  // ── se caiu no login, logar ───────────────────────────────
  if (url.includes("/accounts/login") || url.includes("/login")) {
    log(`[conectar] ${contaId.slice(0, 8)} redirecionado para login`);

    try {
      const userInput = await esperarSeletor(page, 'input[name="username"]', { timeout: 10_000 });
      if (usuario) {
        await userInput.fill(usuario);
      }

      if (senha) {
        const passInput = await esperarSeletor(page, 'input[name="password"]', { timeout: 5_000 });
        await passInput.fill(senha);
      }

      const loginBtn = await page.waitForSelector('button[type="submit"]', { timeout: 5_000 });
      await loginBtn.click();

      await page.waitForLoadState("domcontentloaded", { timeout: 30_000 });
      await ev("conectar_login");
      await sleep(3000);

      // navegar de novo para o link mágico após o login
      await page.goto(link_add, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await sleep(3000);
    } catch (e) {
      await ev("conectar_login_falhou");
      return { ok: false, erro: `OAUTH_RECUSADO (login falhou: ${e.message})` };
    }
  }

  // ── tela do OAuth / permissão ─────────────────────────────
  const inicioAuth = Date.now();

  while (Date.now() - inicioAuth < OPERADOR_TIMEOUT) {
    const urlAtual = page.url();
    const textoAtual = await page.evaluate(() => document.body?.innerText ?? "");

    // sucesso: voltou para o app
    if (urlAtual.includes("scalemaster.tech") && !urlAtual.includes("/add/")) {
      await ev("conectar_ok");
      log(`[conectar] ${contaId.slice(0, 8)} conectada com sucesso`);
      return { ok: true };
    }

    // página de confirmação do IG — clicar em "Permitir" / "Allow" / "Authorize"
    if (
      textoAtual.includes("Permitir") ||
      textoAtual.includes("Allow") ||
      textoAtual.includes("Authorize") ||
      textoAtual.includes("autorizar")
    ) {
      try {
        const allowBtn = await page.waitForSelector(
          'button:has-text("Permitir"), button:has-text("Allow"), button:has-text("Authorize"), button:has-text("autorizar")',
          { timeout: 5_000 }
        );
        await allowBtn.click();
        await ev("conectar_permitiu");
        await sleep(5000);
        continue;
      } catch {
        // botão pode ter sumido
      }
    }

    // recusa explícita
    if (
      textoAtual.includes("denied") ||
      textoAtual.includes("recusado") ||
      textoAtual.includes("Error") ||
      textoAtual.includes("error")
    ) {
      const { texto } = await dumpTela(page);
      await ev("conectar_recusado");
      return { ok: false, erro: "OAUTH_RECUSADO" };
    }

    // link inválido ou expirado
    if (
      textoAtual.includes("Sorry") ||
      textoAtual.includes("expired") ||
      textoAtual.includes("expirado") ||
      textoAtual.includes("not found")
    ) {
      await ev("conectar_link_invalido");
      return { ok: false, erro: "OAUTH_LINK_INVALIDO" };
    }

    await sleep(3000);
  }

  // timeout
  await ev("conectar_timeout");
  return { ok: false, erro: "OAUTH_RECUSADO" };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
