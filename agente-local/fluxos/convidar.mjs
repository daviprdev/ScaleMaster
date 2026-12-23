/**
 * fluxos/convidar.mjs — Envia convite de tester pelo perfil convidador.
 *
 * Abre o perfil do convidador (AGENTE_CONVIDADOR_CONTA_ID), busca o
 * usuário da conta nova no Meta Developers e envia convite de tester.
 */
import { esperarSeletor, digitarComAtraso } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";

const TIMEOUT_TELA = 15_000;

export async function convidar(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const appId = payload.app_id;
  const usuarioConta = payload.usuario;

  if (!appId || !usuarioConta) {
    return { ok: false, erro: "CONVIDAR_DADOS_FALTANDO" };
  }

  try {
    // decisão: abre diretamente a página de roles do app no Meta for Developers
    const rolesUrl = `https://developers.facebook.com/apps/${appId}/roles/roles/`;
    await page.goto(rolesUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await ev("roles_aberto");
    await new Promise((r) => setTimeout(r, 3_000));

    // Procura botão "Add Testers" ou "Adicionar Testers"
    let addBtn = null;
    try {
      addBtn = await page.waitForSelector('button:has-text("Add Testers"), button:has-text("Adicionar"), a:has-text("Add Testers")', { timeout: TIMEOUT_TELA });
    } catch {
      // tenta pelo aria-label
      addBtn = await page.waitForSelector('[aria-label*="Add"], [aria-label*="Adicionar"]', { timeout: 5_000 });
    }

    if (addBtn) {
      await addBtn.click();
      await new Promise((r) => setTimeout(r, 2_000));
      await ev("add_testers_clicado");
    }

    // Preenche o campo de busca com o username do Instagram
    const searchInput = await esperarSeletor(page, 'input[placeholder*="username"], input[placeholder*="Username"], input[type="text"]');
    if (searchInput) {
      await digitarComAtraso(page, searchInput.toString(), usuarioConta);
      await new Promise((r) => setTimeout(r, 2_000));
    }

    // Confirma / Submit
    let submitBtn = null;
    try {
      submitBtn = await page.waitForSelector('button:has-text("Submit"), button:has-text("Enviar"), button[type="submit"]', { timeout: TIMEOUT_TELA });
    } catch {
      // tenta Enter
      await page.keyboard.press("Enter");
    }
    if (submitBtn) {
      await submitBtn.click();
    }

    await new Promise((r) => setTimeout(r, 3_000));
    await ev("convite_enviado");

    log(`[convidar] convite enviado para ${usuarioConta} no app ${appId}`);
    return { ok: true };
  } catch (e) {
    await ev("convidar_erro");
    return { ok: false, erro: `CONVIDAR_ERRO: ${e.message}` };
  }
}
