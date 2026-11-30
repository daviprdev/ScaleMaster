/**
 * Cliente da API local do AdsPower (http://127.0.0.1:50325).
 * Sem dependências externas: usa fetch nativo do Node 18+.
 */
const BASE = "http://127.0.0.1:50325";

let _apiKey = "";

export function setApiKey(key) {
  _apiKey = key;
  console.log(`[api] API key configurada (${key ? key.slice(0, 8) + "..." : "VAZIA"})`);
}

function authHeaders() {
  const h = {};
  if (_apiKey) h["Authorization"] = `Bearer ${_apiKey}`;
  return h;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, params = {}) {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: authHeaders() });
    const json = await res.json();
    if (json.code === 0) return json.data;
    if (json.msg?.includes("Too many request") && attempt < 2) {
      await wait(3000 * (attempt + 1));
      continue;
    }
    throw new Error(`AdsPower ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
}

async function callPost(path, body = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (json.code === 0) return json.data;
    if (json.msg?.includes("Too many request") && attempt < 2) {
      await wait(3000 * (attempt + 1));
      continue;
    }
    throw new Error(`AdsPower POST ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
}

export async function criarPerfil({ name, proxy, fingerprint }) {
  const hasProxy = proxy && proxy.host && proxy.port;
  return callPost("/api/v1/user/create", {
    name,
    group_id: "0",
    fingerprint_config: {
      ...fingerprint,
    },
    user_proxy_config: hasProxy
      ? {
          proxy_soft: "other",
          proxy_type: "http",
          proxy_host: proxy.host,
          proxy_port: String(proxy.port),
          proxy_user: proxy.user || "",
          proxy_password: proxy.pass || "",
        }
      : { proxy_soft: "no_proxy" },
  });
}

export async function abrirPerfil(userId) {
  return call("/api/v1/browser/start", { user_id: userId });
}

export async function fecharPerfil(userId) {
  return call("/api/v1/browser/stop", { user_id: userId });
}

export async function apagarPerfil(userId) {
  return callPost("/api/v1/user/delete", { user_ids: [userId] });
}

export async function listarPerfis(page = 1, pageSize = 100) {
  return call("/api/v1/user/list", { page, page_size: pageSize });
}

export async function contarPerfis() {
  const data = await listarPerfis(1, 1);
  return data?.page_count ?? 0;
}
