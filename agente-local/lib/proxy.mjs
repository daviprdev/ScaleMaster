/**
 * proxy.mjs — Health check antes de qualquer tela.
 *
 * 1. ipinfo.io/json: IP visível, rejeita se org contém "hosting"
 * 2. Instagram.com: rejeita 429 e checkpoint na home
 * 3. Reprovou: marca queimado no SaaS, pede proxy novo, máximo 3 tentativas
 */
import { log } from "../sync.mjs";

const IPINFO_TIMEOUT = 10_000;
const IG_TIMEOUT = 15_000;
const MAX_PROXY_RETRIES = 3;

export async function healthCheck(page, { contaId, saasUrl, saasToken }) {
  for (let tentativa = 1; tentativa <= MAX_PROXY_RETRIES; tentativa++) {
    const resultado = await verificarProxy(page);

    if (resultado.ok) {
      log(`[proxy] ${contaId.slice(0, 8)}: IP ${resultado.ip} (${resultado.org ?? "?"}) — ok`);
      return { ok: true, ip: resultado.ip };
    }

    log(`[proxy] ${contaId.slice(0, 8)} tentativa ${tentativa}/${MAX_PROXY_RETRIES}: ${resultado.erro}`);

    if (tentativa < MAX_PROXY_RETRIES) {
      // marca queimado e espera proxy novo — a ser implementado quando o SaaS tiver a rota
      await sleep(2000);
    }
  }

  return { ok: false, erro: "PROXY_QUEIMADO" };
}

async function verificarProxy(page) {
  // 1. ipinfo.io
  try {
    const res = await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: IPINFO_TIMEOUT });
    const body = await page.evaluate(() => {
      try { return JSON.parse(document.body.innerText); } catch { return null; }
    });

    if (!body?.ip) {
      return { ok: false, erro: "PROXY_SEM_SAIDA" };
    }

    const org = String(body.org ?? "").toLowerCase();
    if (org.includes("hosting") || org.includes("datacenter") || org.includes("server")) {
      return { ok: false, erro: `PROXY_QUEIMADO (org: ${body.org})` };
    }

    // 2. Instagram home
    try {
      const igRes = await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: IG_TIMEOUT });
      const status = igRes?.status() ?? 0;

      if (status === 429) {
        return { ok: false, erro: "PROXY_QUEIMADO (429 no IG)" };
      }

      const url = page.url();
      if (url.includes("/challenge/") || url.includes("/accounts/login/")) {
        // checkpoint ou redirecionou para login — proxy pode estar comprometida
        return { ok: false, erro: "PROXY_LEASE_CAIU (checkpoint)" };
      }

      return { ok: true, ip: body.ip, org: body.org };
    } catch (e) {
      return { ok: false, erro: `PROXY_SEM_SAIDA (IG timeout: ${e.message})` };
    }
  } catch (e) {
    return { ok: false, erro: `PROXY_SEM_SAIDA (ipinfo timeout: ${e.message})` };
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
