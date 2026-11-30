/**
 * Cliente da API local do AdsPower (http://127.0.0.1:50325).
 * Sem dependências externas: usa fetch nativo do Node 18+.
 */
import { readFileSync } from "fs";
import { join, resolve } from "path";

const BASE = "http://127.0.0.1:50325";

let _apiKey = "";
try {
  const cfg = JSON.parse(readFileSync(join(resolve("."), "config.json"), "utf-8"));
  _apiKey = cfg.adsApiKey || "";
} catch {}

export function setApiKey(key) { _apiKey = key; }

function authHeaders() {
  const h = {};
  if (_apiKey) h["Authorization"] = `Bearer ${_apiKey}`;
  return h;
}

async function call(path, params = {}) {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, { headers: authHeaders() });
  const json = await res.json();
  if (json.code !== 0) {
    throw new Error(`AdsPower ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
  return json.data;
}

async function callPost(path, body = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (json.code !== 0) {
    throw new Error(`AdsPower POST ${path}: ${json.msg ?? JSON.stringify(json)}`);
  }
  return json.data;
}

export async function criarPerfil({ name, proxy, fingerprint }) {
  return callPost("/api/v1/user/create", {
    name,
    group_id: "0",
    platform: "instagram",
    fingerprint_config: {
      ...fingerprint,
    },
    proxy_config: {
      proxy_type: "https",
      proxy_host: proxy.host,
      proxy_port: proxy.port,
      proxy_user: proxy.user,
      proxy_password: proxy.pass,
    },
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
