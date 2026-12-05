import { createHash } from "crypto";
import { readFile } from "fs/promises";
import { resolve } from "path";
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

export function derivarSessaoHash(conta) {
  return createHash("sha256").update(conta).digest("hex").slice(0, 16);
}

export function parseProxy(proxyUrl) {
  const url = new URL(proxyUrl.trim());
  return {
    protocol: url.protocol.replace(":", ""),
    host: url.hostname,
    port: url.port,
    user: decodeURIComponent(url.username) || undefined,
    pass: decodeURIComponent(url.password) || undefined,
  };
}

/**
 * Load proxy pool: array of URL strings, or path to a file with one URL per line.
 */
export async function carregarPool(poolConfig) {
  if (!poolConfig) return [];
  if (Array.isArray(poolConfig)) return poolConfig.filter(Boolean);
  if (typeof poolConfig === "string") {
    if (poolConfig.startsWith("http")) return [poolConfig];
    try {
      const raw = await readFile(resolve(poolConfig), "utf-8");
      return raw.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    } catch {
      return poolConfig ? [poolConfig] : [];
    }
  }
  return [];
}

export function proxyDoPool(pool, conta) {
  if (!pool?.length) return null;
  const hash = createHash("sha256").update(conta).digest();
  const idx = hash.readUInt32BE(0) % pool.length;
  const parsed = parseProxy(pool[idx]);
  const sessaoSuffix = derivarSessaoHash(conta);
  if (parsed.user) {
    parsed.user = `${parsed.user}-session-${sessaoSuffix}`;
  }
  parsed.sessao = sessaoSuffix;
  return parsed;
}

/**
 * Test proxy connectivity before opening session.
 * Retries up to 3 times with different pool entries on failure.
 */
export async function testarProxy(pool, conta, log) {
  if (!pool?.length) return null;
  const MAX_RETRIES = 3;
  const hash = createHash("sha256").update(conta).digest();
  const baseIdx = hash.readUInt32BE(0);

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const idx = (baseIdx + attempt) % pool.length;
    const parsed = parseProxy(pool[idx]);
    const sessaoSuffix = derivarSessaoHash(conta);
    if (parsed.user) {
      parsed.user = `${parsed.user}-session-${sessaoSuffix}`;
    }
    parsed.sessao = sessaoSuffix;

    try {
      const proxyUrl = `${parsed.protocol || "http"}://${parsed.user ? `${encodeURIComponent(parsed.user)}:${encodeURIComponent(parsed.pass || "")}@` : ""}${parsed.host}:${parsed.port}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch("https://ipinfo.io/json", {
        signal: controller.signal,
        headers: { "User-Agent": "curl/8.0" },
      }).catch(() => null);
      clearTimeout(timer);
      if (res?.ok) {
        log("proxy_test", `OK: ${parsed.host}:${parsed.port} (tentativa ${attempt + 1})`);
        return parsed;
      }
      log("proxy_test", `Falha HTTP ${res?.status} em ${parsed.host}:${parsed.port}`);
    } catch (err) {
      log("proxy_test", `Erro: ${err.message?.slice(0, 60)} em ${parsed.host}:${parsed.port}`);
    }
    await sleep(1000);
  }

  log("proxy_test", "Todas as proxies falharam — prosseguindo sem proxy");
  return null;
}

export async function verificarIpNoBrowser(page, log) {
  try {
    await page.goto("https://ipinfo.io/json", { waitUntil: "domcontentloaded", timeout: 30000 });
    await sleep(500);
    const data = await page.evaluate(() => {
      try { return JSON.parse(document.body.innerText); } catch { return {}; }
    });
    if (!data.ip) {
      if (log) log("proxy_check", "Não conseguiu ler IP no browser");
      return { ok: false, ip: null, country: null };
    }
    if (log) log("proxy_ok", `IP: ${data.ip}, País: ${data.country}`);
    return { ok: true, ip: data.ip, country: data.country };
  } catch (err) {
    if (log) log("proxy_check", `Erro: ${err.message?.slice(0, 60)}`);
    return { ok: false, ip: null, country: null };
  }
}
