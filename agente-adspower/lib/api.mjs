/**
 * Cliente da API local do AdsPower (http://127.0.0.1:50325).
 *
 * Padrões vindos do projeto de referência:
 * - Throttle global serializado (1.1s entre qualquer request)
 * - API key como query param (?api_key=...)
 * - Retry separado para erros transientes (ECONNRESET, timeout)
 */
const BASE = "http://127.0.0.1:50325";

let _apiKey = "";

export function setApiKey(key) {
  _apiKey = key;
  console.log(`[api] API key configurada (${key ? key.slice(0, 8) + "..." : "VAZIA"})`);
}

// --- Throttle global serializado ---
const RATE_LIMIT_MS = 1100;
let _rlChain = Promise.resolve();
let _rlLastAt = 0;

function _throttleGlobal() {
  const run = _rlChain.then(async () => {
    const since = Date.now() - _rlLastAt;
    if (since < RATE_LIMIT_MS) await new Promise((r) => setTimeout(r, RATE_LIMIT_MS - since));
    _rlLastAt = Date.now();
  });
  _rlChain = run.catch(() => {});
  return run;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function isTransient(err) {
  const msg = err.message || "";
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|socket hang up/i.test(msg);
}

function buildUrl(path, params = {}) {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  return url;
}

function authHeaders() {
  const h = {};
  if (_apiKey) h["Authorization"] = `Bearer ${_apiKey}`;
  return h;
}

async function call(path, params = {}) {
  await _throttleGlobal();
  const url = buildUrl(path, params);

  for (let attempt = 0; attempt < 3; attempt++) {
    let res, json;
    try {
      res = await fetch(url, { headers: authHeaders() });
      json = await res.json();
    } catch (err) {
      if (isTransient(err) && attempt < 2) {
        await wait(2000 * (attempt + 1));
        await _throttleGlobal();
        continue;
      }
      throw err;
    }
    if (json.code === 0) return json.data;
    if (json.msg?.includes("Too many request") && attempt < 2) {
      await wait(2000 * (attempt + 1));
      await _throttleGlobal();
      continue;
    }
    throw new Error(`AdsPower ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
}

async function callPost(path, body = {}) {
  await _throttleGlobal();
  const url = buildUrl(path);

  for (let attempt = 0; attempt < 3; attempt++) {
    let res, json;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      json = await res.json();
    } catch (err) {
      if (isTransient(err) && attempt < 2) {
        await wait(2000 * (attempt + 1));
        await _throttleGlobal();
        continue;
      }
      throw err;
    }
    if (json.code === 0) return json.data;
    if (json.msg?.includes("Too many request") && attempt < 2) {
      await wait(2000 * (attempt + 1));
      await _throttleGlobal();
      continue;
    }
    throw new Error(`AdsPower POST ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
}

export async function abrirPerfil(userId) {
  return call("/api/v1/browser/start", { user_id: userId });
}

export async function fecharPerfil(userId) {
  return call("/api/v1/browser/stop", { user_id: userId });
}

export async function listarPerfis(page = 1, pageSize = 100) {
  return call("/api/v1/user/list", { page, page_size: pageSize });
}

export async function statusPerfil(userId) {
  return call("/api/v1/browser/active", { user_id: userId });
}

export async function atualizarRemark(userId, remark) {
  return callPost("/api/v1/user/update", { user_id: userId, remark });
}

export async function apagarPerfil(userId) {
  return callPost("/api/v1/user/delete", { user_ids: [userId] });
}

export async function detalhesPerfil(userId) {
  const data = await call("/api/v1/user/list", { user_id: userId });
  const list = data?.list ?? [];
  return list[0] || null;
}

const TZ_MAP = {
  BR: { tz: "America/Sao_Paulo", lang: ["pt-BR", "pt"] },
  US: { tz: "America/New_York", lang: ["en-US", "en"] },
  GB: { tz: "Europe/London", lang: ["en-GB", "en"] },
  DE: { tz: "Europe/Berlin", lang: ["de-DE", "de"] },
  FR: { tz: "Europe/Paris", lang: ["fr-FR", "fr"] },
  ES: { tz: "Europe/Madrid", lang: ["es-ES", "es"] },
  PT: { tz: "Europe/Lisbon", lang: ["pt-PT", "pt"] },
  IT: { tz: "Europe/Rome", lang: ["it-IT", "it"] },
  AR: { tz: "America/Argentina/Buenos_Aires", lang: ["es-AR", "es"] },
  MX: { tz: "America/Mexico_City", lang: ["es-MX", "es"] },
  CO: { tz: "America/Bogota", lang: ["es-CO", "es"] },
  CL: { tz: "America/Santiago", lang: ["es-CL", "es"] },
};

export async function atualizarFingerprint(userId, country) {
  const cfg = TZ_MAP[country] || TZ_MAP.BR;
  return callPost("/api/v1/user/update", {
    user_id: userId,
    fingerprint_config: { timezone: cfg.tz, language: cfg.lang },
  });
}

export async function listarPerfisAtivos() {
  return call("/api/v1/browser/local-active");
}

export async function checkAlive() {
  return call("/api/v1/user/list", { page: 1, page_size: 1 });
}
