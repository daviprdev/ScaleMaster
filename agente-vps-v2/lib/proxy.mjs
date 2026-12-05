import { createHash } from "crypto";
import { sleep } from "./util.mjs";

const PAISES = {
  BR: { timezone: "America/Sao_Paulo", locale: "pt-BR" },
  US: { timezone: "America/New_York", locale: "en-US" },
  GB: { timezone: "Europe/London", locale: "en-GB" },
  DE: { timezone: "Europe/Berlin", locale: "de-DE" },
  FR: { timezone: "Europe/Paris", locale: "fr-FR" },
  ES: { timezone: "Europe/Madrid", locale: "es-ES" },
  PT: { timezone: "Europe/Lisbon", locale: "pt-PT" },
  AR: { timezone: "America/Buenos_Aires", locale: "es-AR" },
  MX: { timezone: "America/Mexico_City", locale: "es-MX" },
  CO: { timezone: "America/Bogota", locale: "es-CO" },
  IT: { timezone: "Europe/Rome", locale: "it-IT" },
};

export function paisConfig(codigo) {
  return PAISES[codigo?.toUpperCase()] || PAISES.BR;
}

export function derivarSessao(conta, proxyUrl) {
  const hash = createHash("sha256").update(conta).digest("hex").slice(0, 16);
  const url = new URL(proxyUrl);
  if (url.username) {
    url.username = `${url.username}-session-${hash}`;
  }
  return url.toString();
}

export function parseProxy(proxyUrl) {
  const url = new URL(proxyUrl);
  return {
    server: `${url.protocol}//${url.hostname}:${url.port}`,
    username: url.username || undefined,
    password: url.password || undefined,
  };
}

export async function verificarIpNoBrowser(page, ipEsperado, log) {
  await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: 30000 });
  await sleep(500);
  const data = await page.evaluate(() => {
    try { return JSON.parse(document.body.innerText); } catch { return {}; }
  });
  if (!data.ip) {
    log("proxy_check", "Não conseguiu ler IP no browser");
    return { ok: false, ip: null, country: null };
  }
  if (ipEsperado && data.ip !== ipEsperado) {
    log("proxy_divergente", `Browser IP ${data.ip} ≠ esperado ${ipEsperado}`);
    return { ok: false, ip: data.ip, country: data.country };
  }
  log("proxy_ok", `IP: ${data.ip}, País: ${data.country}`);
  return { ok: true, ip: data.ip, country: data.country };
}

export function proxyDoPool(pool, conta) {
  if (!pool?.length) return null;
  const hash = createHash("sha256").update(conta).digest();
  const idx = hash.readUInt32BE(0) % pool.length;
  return derivarSessao(conta, pool[idx]);
}
