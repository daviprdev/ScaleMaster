/**
 * montar-conta.mjs — montagem (conexão ao SaaS) no mesmo contexto da criação.
 *
 * Abre perfil alvo → destaque → link → Permitir → "Conta conectada".
 * Verifica @ antes de Permitir.
 */
import {
  clickText, waitText, saveDebug, dismissInterstitials,
} from "../lib/input.mjs";
import { sleep, randomDelay } from "../lib/util.mjs";

const NAV_TIMEOUT = 60000;
const D_SMALL = [200, 500];
const D_MED = [500, 1200];
const D_NAV = [800, 1500];

export async function montarConta({ page, context, username, input, debugDir, log }) {
  const { perfilAlvo, nomeDestaque, linkSaas } = input;

  // ── 1. Abrir perfil alvo ──────────────────────────────────────
  const perfilUrl = `https://www.instagram.com/${perfilAlvo.replace(/^@/, "")}/`;
  log("montar", `Abrindo ${perfilUrl}`);
  await page.goto(perfilUrl, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(2000);
  await dismissInterstitials(page);
  await saveDebug(page, debugDir, "montar-perfil-alvo", log);

  // ── 2. Abrir destaque pelo nome ───────────────────────────────
  if (nomeDestaque) {
    log("destaque", `Procurando destaque: ${nomeDestaque}`);
    const destaqueClicou = await clickText(page, nomeDestaque, { timeout: 8000 });
    if (!destaqueClicou) {
      // Tentar pelo header do destaque (pode estar em formato de imagem com alt)
      const altClicou = await page.locator(`img[alt*="${nomeDestaque}"]`).first().click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (!altClicou) {
        log("destaque_nao_encontrado", nomeDestaque);
        throw new Error("DESTAQUE_NAO_ENCONTRADO");
      }
    }
    await sleep(2000);
    await saveDebug(page, debugDir, "montar-destaque", log);

    // Clicar no link dentro do story do destaque
    const linkClicou = await clickText(page, /ver.*link|see.*link|saiba.*mais|learn.*more|visit.*link/i, { timeout: 8000 });
    if (!linkClicou) {
      // Tentar clicar no sticker de link diretamente
      const stickerClicou = await page.locator('[data-testid*="link"], a[href*="scalemaster"], [role="link"]').first()
        .click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (!stickerClicou) {
        log("link_sticker_nao_encontrado", "Tentando abrir link SaaS direto");
      }
    }
    await sleep(2000);
  }

  // ── 3. Abrir link SaaS diretamente se destaque falhou ─────────
  const currentUrl = page.url();
  if (!currentUrl.includes("scalemaster")) {
    log("link_direto", "Abrindo link SaaS direto");
    await page.goto(linkSaas, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    await sleep(2000);
  }

  await saveDebug(page, debugDir, "montar-link-saas", log);

  // ── 4. Fluxo "Continuar com Instagram" ────────────────────────
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const clicou = await clickText(page, /Continuar com Instagram|Continue with Instagram/i, { timeout: 5000 });
    if (!clicou) {
      log("montar_btn", `Tentativa ${tentativa + 1}: botão não encontrado`);
      await randomDelay(...D_MED);
      continue;
    }
    await randomDelay(...D_MED);
    break;
  }

  await sleep(2000);
  await saveDebug(page, debugDir, "montar-pre-permitir", log);

  // ── 5. Verificar @ antes de Permitir ──────────────────────────
  const telaText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
  const matchAt = telaText.match(/@([a-zA-Z0-9_.]+)/);
  if (matchAt && matchAt[1].toLowerCase() !== username.toLowerCase()) {
    log("conexao_outra_conta", `Tela mostra @${matchAt[1]}, esperado @${username}`);
    await saveDebug(page, debugDir, "montar-outra-conta", log);
    throw new Error("CONEXAO_OUTRA_CONTA");
  }
  if (matchAt) log("montar_at", `@ correto: ${matchAt[1]}`);

  // ── 6. Permitir ───────────────────────────────────────────────
  const permitiu = await clickText(page, /^Permitir$|^Allow$|^Autorizar$|^Authorize$/i, { timeout: 10000 });
  if (!permitiu) {
    // Pode já ter passado automático
    log("montar_permitir", "Botão Permitir não encontrado — verificando conexão");
  }
  await sleep(3000);
  await saveDebug(page, debugDir, "montar-pos-permitir", log);

  // ── 7. Esperar "Conta conectada" ──────────────────────────────
  const conectada = await waitText(page, /Conta conectada|conectada com sucesso|Account connected/i, 15000);
  if (!conectada) {
    log("montar_timeout", "Não confirmou conexão em 15 s");
    await saveDebug(page, debugDir, "montar-sem-confirmacao", log);
    throw new Error("SAAS_NAO_CONFIRMOU");
  }
  log("montar_ok", "Conta conectada");

  return true;
}
