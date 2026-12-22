/**
 * tela.mjs — Espera por seletor/role/texto com timeout e print no estouro.
 *
 * Funções auxiliares para interagir com páginas do Instagram.
 */
import { log } from "../sync.mjs";

const TIMEOUT_PADRAO = 30_000;

export async function esperarSeletor(page, seletor, { timeout = TIMEOUT_PADRAO, visivel = true } = {}) {
  try {
    const el = await page.waitForSelector(seletor, {
      state: visivel ? "visible" : "attached",
      timeout,
    });
    return el;
  } catch (e) {
    await printNoEstouro(page, `seletor_${seletor.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 30)}`);
    throw new Error(`Timeout esperando "${seletor}": ${e.message}`);
  }
}

export async function esperarTexto(page, texto, { timeout = TIMEOUT_PADRAO } = {}) {
  try {
    const el = await page.waitForSelector(`text="${texto}"`, {
      state: "visible",
      timeout,
    });
    return el;
  } catch (e) {
    await printNoEstouro(page, `texto_${texto.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 30)}`);
    throw new Error(`Timeout esperando texto "${texto}": ${e.message}`);
  }
}

export async function esperarRole(page, role, name, { timeout = TIMEOUT_PADRAO } = {}) {
  try {
    const el = await page.getByRole(role, { name }).waitFor({ state: "visible", timeout });
    return page.getByRole(role, { name });
  } catch (e) {
    await printNoEstouro(page, `role_${role}_${String(name).replace(/[^a-zA-Z0-9]/g, "_").slice(0, 20)}`);
    throw new Error(`Timeout esperando role="${role}" name="${name}": ${e.message}`);
  }
}

export async function esperarNavegacao(page, { timeout = TIMEOUT_PADRAO, waitUntil = "domcontentloaded" } = {}) {
  try {
    await page.waitForLoadState(waitUntil, { timeout });
  } catch (e) {
    await printNoEstouro(page, "navegacao");
    throw new Error(`Timeout na navegação: ${e.message}`);
  }
}

export async function digitarComAtraso(page, seletor, texto, { atrasoMin = 40, atrasoMax = 140 } = {}) {
  const el = await esperarSeletor(page, seletor);
  await el.click();
  for (const char of texto) {
    await el.type(char, { delay: atrasoMin + Math.floor(Math.random() * (atrasoMax - atrasoMin)) });
  }
}

export async function dumpTela(page) {
  try {
    const texto = await page.evaluate(() => document.body?.innerText ?? "");
    const url = page.url();
    return { url, texto: texto.slice(0, 2000) };
  } catch {
    return { url: "?", texto: "" };
  }
}

async function printNoEstouro(page, nome) {
  try {
    const png = await page.screenshot({ type: "png", timeout: 5000 });
    log(`[tela] print de estouro salvo (${nome}, ${png.length} bytes)`);
  } catch {
    // sem print — segue
  }
}
