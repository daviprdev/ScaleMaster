/**
 * proxy.mjs — Health check antes de qualquer tela.
 *
 * 1. ipinfo.io/json: IP visível, rejeita se org contém "hosting"
 * 2. Instagram.com: rejeita 429 e checkpoint na home
 * 3. ALERTA_ROBO e checkpoint: 2 retries com nova proxy (PROXY_QUEIMADO), depois falha
 */
import { log } from "../sync.mjs";

const IPINFO_TIMEOUT = 10_000;
const IG_TIMEOUT = 15_000;
const MAX_PROXY_RETRIES = 3;

export async function healthCheck(page, { contaId, proxyId, saasUrl, saasToken }) {
  for (let tentativa = 1; tentativa <= MAX_PROXY_RETRIES; tentativa++) {
    const resultado = await verificarProxy(page);

    if (resultado.ok) {
      log(`[proxy] ${contaId.slice(0, 8)}: IP ${resultado.ip} (${resultado.org ?? "?"}) — ok`);
      return { ok: true, ip: resultado.ip };
    }

    log(`[proxy] ${contaId.slice(0, 8)} tentativa ${tentativa}/${MAX_PROXY_RETRIES}: ${resultado.erro}`);

    if (resultado.erro?.includes("ALERTA_ROBO") || resultado.erro?.includes("checkpoint")) {
      if (tentativa < MAX_PROXY_RETRIES) {
        log(`[proxy] ${contaId.slice(0, 8)} PROXY_QUEIMADO, tentando nova proxy...`);
        await reportarProxyQueimada(contaId, resultado.erro, { saasUrl, saasToken, proxyId });
        await sleep(3000);
        continue;
      }
    }

    if (tentativa < MAX_PROXY_RETRIES) {
      await sleep(2000);
    }
  }

  return { ok: false, erro: "PROXY_QUEIMADO" };
}

async function verificarProxy(page) {
  try {
    await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: IPINFO_TIMEOUT });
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

    try {
      const igRes = await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: IG_TIMEOUT });
      const status = igRes?.status() ?? 0;

      if (status === 429) {
        return { ok: false, erro: "PROXY_QUEIMADO (429 no IG)" };
      }

      const url = page.url();
      if (url.includes("/challenge/")) {
        return { ok: false, erro: "ALERTA_ROBO (checkpoint)" };
      }
      if (url.includes("/accounts/login/")) {
        return { ok: true, ip: body.ip, org: body.org };
      }

      const texto = await page.evaluate(() => document.body?.innerText ?? "");
      if (texto.includes("Suspicious") || texto.includes("suspicious")) {
        return { ok: false, erro: "ALERTA_ROBO (suspicious)" };
      }

      return { ok: true, ip: body.ip, org: body.org };
    } catch (e) {
      return { ok: false, erro: `PROXY_SEM_SAIDA (IG timeout: ${e.message})` };
    }
  } catch (e) {
    return { ok: false, erro: `PROXY_SEM_SAIDA (ipinfo timeout: ${e.message})` };
  }
}

async function reportarProxyQueimada(contaId, erro, { saasUrl, saasToken, proxyId }) {
  if (!proxyId) return;
  try {
    await fetch(`${saasUrl}/api/contas/proxies/${proxyId}/queimar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${saasToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ erro }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // falha silenciosa
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
