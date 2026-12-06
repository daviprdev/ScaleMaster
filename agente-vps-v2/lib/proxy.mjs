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

function encComp(s) {
  return encodeURIComponent(s).replace(/%40/g, "%40").replace(/%3A/g, "%3A").replace(/%2F/g, "%2F").replace(/%23/g, "%23");
}

/**
 * Parse a proxy line. Accepts:
 *   - http://user:pass@host:port
 *   - socks5://user:pass@host:port
 *   - host:port:user:pass  (raw format)
 */
export function parseProxyLine(line) {
  const trimmed = (line || "").trim();
  if (!trimmed) return null;

  if (/^(https?|socks[45]):\/\//.test(trimmed)) {
    const url = new URL(trimmed);
    return {
      protocol: url.protocol.replace(":", ""),
      host: url.hostname,
      port: url.port,
      user: url.username ? decodeURIComponent(url.username) : undefined,
      pass: url.password ? decodeURIComponent(url.password) : undefined,
      raw: trimmed,
    };
  }

  const parts = trimmed.split(":");
  if (parts.length >= 4) {
    const host = parts[0];
    const port = parts[1];
    const user = parts[2];
    const pass = parts.slice(3).join(":");
    return {
      protocol: "http",
      host,
      port,
      user: user || undefined,
      pass: pass || undefined,
      raw: trimmed,
    };
  }

  if (parts.length === 2) {
    return { protocol: "http", host: parts[0], port: parts[1], user: undefined, pass: undefined, raw: trimmed };
  }

  return null;
}

function proxyKey(parsed) {
  return `${parsed.host}:${parsed.port}:${parsed.user || ""}`;
}

function proxyUrl(parsed) {
  const proto = parsed.protocol || "http";
  const auth = parsed.user ? `${encComp(parsed.user)}:${encComp(parsed.pass || "")}@` : "";
  return `${proto}://${auth}${parsed.host}:${parsed.port}`;
}

/**
 * Load proxy pool: array of URL strings, path to a file, or single string.
 * Dedupes by host:port:user.
 */
export async function carregarPool(poolConfig) {
  let lines = [];
  if (!poolConfig) return [];
  if (Array.isArray(poolConfig)) {
    lines = poolConfig.filter(Boolean);
  } else if (typeof poolConfig === "string") {
    if (/^(https?|socks[45]):\/\//.test(poolConfig) || /^\d/.test(poolConfig)) {
      lines = [poolConfig];
    } else {
      try {
        const raw = await readFile(resolve(poolConfig), "utf-8");
        lines = raw.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
      } catch {
        return poolConfig ? [poolConfig] : [];
      }
    }
  }

  const seen = new Set();
  const result = [];
  for (const line of lines) {
    const parsed = parseProxyLine(line);
    if (!parsed) continue;
    const key = proxyKey(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(line.trim());
  }
  return result;
}

/**
 * Allocate the next unburned proxy from the pool.
 * Returns { parsed, index, url } or null if all burned.
 */
export function alocarProxy(pool, queimadas) {
  for (let i = 0; i < pool.length; i++) {
    const parsed = parseProxyLine(pool[i]);
    if (!parsed) continue;
    const key = proxyKey(parsed);
    if (queimadas.has(key)) continue;
    return { parsed, index: i, url: proxyUrl(parsed) };
  }
  return null;
}

/**
 * Mark a proxy as burned so it won't be reused.
 */
export function queimarProxy(parsed, queimadas) {
  queimadas.add(proxyKey(parsed));
}

/**
 * Test a proxy line: 2 requests to ipinfo.io/json, 25s timeout, 2 retries.
 * Returns { ok, ip, country, warning } or { ok: false, error }.
 */
export async function testarProxyLinha(proxyLine, log) {
  const parsed = parseProxyLine(proxyLine);
  if (!parsed) return { ok: false, error: "PARSE_FALHOU" };

  const url = proxyUrl(parsed);
  const MAX_ATTEMPTS = 2;
  const TIMEOUT = 25000;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const ips = [];
      for (let req = 0; req < 2; req++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT);
        const res = await fetch("https://ipinfo.io/json", {
          signal: controller.signal,
          headers: { "User-Agent": "curl/8.0" },
        });
        clearTimeout(timer);
        if (!res.ok) {
          if (res.status === 407) return { ok: false, error: "CREDENCIAL_INVALIDA" };
          if (res.status === 429) {
            if (log) log("proxy_test", `429 em ${parsed.host}:${parsed.port} — não é culpa da proxy`);
            return { ok: true, ip: null, country: null, warning: "429_RATE_LIMIT" };
          }
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        ips.push(data.ip);
      }

      if (ips[0] && ips[1] && ips[0] === ips[1]) {
        if (log) log("proxy_test", `OK estático: ${parsed.host}:${parsed.port} → ${ips[0]}`);
        return { ok: true, ip: ips[0], country: null, warning: null };
      }

      if (ips[0] && ips[1]) {
        if (log) log("proxy_test", `Port rotativo: ${parsed.host}:${parsed.port} (${ips[0]} ≠ ${ips[1]})`);
        return { ok: true, ip: ips[0], country: null, warning: "PORT_ROTATIVO" };
      }

      return { ok: true, ip: ips[0] || ips[1] || null, country: null, warning: null };
    } catch (err) {
      const msg = err.message || "";
      if (/abort|timeout/i.test(msg)) {
        if (log) log("proxy_test", `Timeout em ${parsed.host}:${parsed.port} (tentativa ${attempt + 1})`);
        await sleep(5000);
        continue;
      }
      if (/ENOTFOUND|ECONNREFUSED/.test(msg)) {
        return { ok: false, error: "HOST_PORTA_INVALIDO" };
      }
      if (log) log("proxy_test", `Erro: ${msg.slice(0, 60)} (tentativa ${attempt + 1})`);
      await sleep(5000);
    }
  }

  return { ok: false, error: "PROXY_MORTA" };
}

/**
 * Verify IP in browser matches the expected IP.
 */
export async function verificarIpNoBrowser(page, expectedIp, log) {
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
    if (expectedIp && data.ip !== expectedIp) {
      if (log) log("proxy_check", `IP divergiu: esperado ${expectedIp}, obteve ${data.ip}`);
      return { ok: false, ip: data.ip, country: data.country, error: "PROXY_ROTANDO" };
    }
    if (log) log("proxy_ok", `IP: ${data.ip}, País: ${data.country}`);
    return { ok: true, ip: data.ip, country: data.country };
  } catch (err) {
    if (log) log("proxy_check", `Erro: ${err.message?.slice(0, 60)}`);
    return { ok: false, ip: null, country: null };
  }
}
