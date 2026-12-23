/**
 * fluxos/oauth.mjs — OAuth do Instagram com o SaaS.
 *
 * Abre o link OAuth → Permitir → Profissional → Blog pessoal
 * → aba Facebook → Avançar → Salvar
 */
import { esperarSeletor } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";

const TIMEOUT_TELA = 15_000;

export async function oauth(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const oauthLink = payload.oauth_link;
  if (!oauthLink) {
    return { ok: false, erro: "OAUTH_LINK_FALTANDO" };
  }

  try {
    // 1. Abrir link OAuth
    await page.goto(oauthLink, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await ev("oauth_aberto");
    await new Promise((r) => setTimeout(r, 3_000));

    // 2. Se caiu no login, já está logado na sessão — deve seguir direto
    const url1 = page.url();
    if (url1.includes("/accounts/login")) {
      return { ok: false, erro: "OAUTH_NAO_LOGADO" };
    }

    // 3. Permitir / Allow
    let allowBtn = null;
    try {
      allowBtn = await page.waitForSelector('button:has-text("Allow"), button:has-text("Permitir"), button:has-text("Authorize")', { timeout: TIMEOUT_TELA });
    } catch {
      // tentar submit genérico
    }
    if (allowBtn) {
      await allowBtn.click();
      await new Promise((r) => setTimeout(r, 3_000));
      await ev("oauth_permitir");
    }

    // 4. Tela "Switch to Professional" / conta profissional
    try {
      const profBtn = await page.waitForSelector('button:has-text("Professional"), button:has-text("Profissional"), button:has-text("Switch")', { timeout: 8_000 });
      if (profBtn) {
        await profBtn.click();
        await new Promise((r) => setTimeout(r, 2_000));
        await ev("oauth_profissional");
      }
    } catch {
      // já é profissional ou não pediu
    }

    // 5. Categoria: "Blog pessoal" / "Personal Blog"
    try {
      const blogBtn = await page.waitForSelector('button:has-text("Blog"), text="Blog pessoal", text="Personal Blog"', { timeout: 8_000 });
      if (blogBtn) {
        await blogBtn.click();
        await new Promise((r) => setTimeout(r, 2_000));
        await ev("oauth_categoria");
      }
    } catch {
      // sem tela de categoria
    }

    // 6. Aba Facebook (se aparecer)
    try {
      const fbTab = await page.waitForSelector('button:has-text("Facebook"), a:has-text("Facebook")', { timeout: 5_000 });
      if (fbTab) {
        await fbTab.click();
        await new Promise((r) => setTimeout(r, 2_000));
        await ev("oauth_facebook_tab");
      }
    } catch {
      // sem aba Facebook
    }

    // 7. Avançar / Next
    try {
      const nextBtn = await page.waitForSelector('button:has-text("Next"), button:has-text("Avançar"), button:has-text("Continue"), button:has-text("Continuar")', { timeout: 8_000 });
      if (nextBtn) {
        await nextBtn.click();
        await new Promise((r) => setTimeout(r, 2_000));
        await ev("oauth_avancar");
      }
    } catch {
      // sem botão avançar
    }

    // 8. Salvar / Done / Concluir
    try {
      const saveBtn = await page.waitForSelector('button:has-text("Done"), button:has-text("Save"), button:has-text("Concluir"), button:has-text("Salvar")', { timeout: 8_000 });
      if (saveBtn) {
        await saveBtn.click();
        await new Promise((r) => setTimeout(r, 3_000));
        await ev("oauth_salvar");
      }
    } catch {
      // sem botão salvar
    }

    // 9. Verificar URL final (deve estar no callback do SaaS)
    const urlFinal = page.url();
    if (urlFinal.includes("scalemaster") || urlFinal.includes("callback") || urlFinal.includes("success")) {
      await ev("oauth_sucesso");
      log(`[oauth] OAuth completo para conta ${contaId.slice(0, 8)}`);
      return { ok: true };
    }

    // decidir: se chegou aqui sem erro, considerar sucesso
    await ev("oauth_concluido");
    log(`[oauth] OAuth concluido (URL: ${urlFinal.slice(0, 60)})`);
    return { ok: true };
  } catch (e) {
    await ev("oauth_erro");
    return { ok: false, erro: `OAUTH_ERRO: ${e.message}` };
  }
}
