/**
 * fluxos/aceitar.mjs — Aceita convite de tester no Instagram.
 *
 * Settings → Apps and Websites → Tester Invites → Accept
 */
import { esperarSeletor } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";

const TIMEOUT_TELA = 15_000;

export async function aceitarConvite(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  try {
    // Abre Settings → Apps and Websites (Instagram web)
    await page.goto("https://www.instagram.com/accounts/manage_access/", { waitUntil: "domcontentloaded", timeout: 30_000 });
    await ev("settings_apps");
    await new Promise((r) => setTimeout(r, 3_000));

    // Procura "Tester Invites" ou convites pendentes
    let invitesLink = null;
    try {
      invitesLink = await page.waitForSelector('a:has-text("Tester"), a:has-text("tester"), button:has-text("Tester")', { timeout: TIMEOUT_TELA });
    } catch {
      // tenta link direto da seção
      const bodyText = await page.evaluate(() => document.body?.innerText ?? "");
      if (bodyText.includes("tester") || bodyText.includes("Tester")) {
        log("[aceitar] seção de tester encontrada no texto");
      }
    }

    if (invitesLink) {
      await invitesLink.click();
      await new Promise((r) => setTimeout(r, 2_000));
    }

    // Procura botão Accept / Aceitar
    let acceptBtn = null;
    try {
      acceptBtn = await page.waitForSelector('button:has-text("Accept"), button:has-text("Aceitar")', { timeout: TIMEOUT_TELA });
    } catch {
      // tenta pelo texto completo da página
      const text = await page.evaluate(() => document.body?.innerText ?? "");
      if (!text.includes("Accept") && !text.includes("Aceitar")) {
        return { ok: false, erro: "ACEITAR_SEM_CONVITE" };
      }
    }

    if (acceptBtn) {
      await acceptBtn.click();
      await new Promise((r) => setTimeout(r, 3_000));
      await ev("convite_aceito");
      log(`[aceitar] convite aceito para conta ${contaId.slice(0, 8)}`);
      return { ok: true };
    }

    return { ok: false, erro: "ACEITAR_BOTAO_NAO_ENCONTRADO" };
  } catch (e) {
    await ev("aceitar_erro");
    return { ok: false, erro: `ACEITAR_ERRO: ${e.message}` };
  }
}
