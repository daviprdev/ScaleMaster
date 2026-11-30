/**
 * Supervisor do agente AdsPower.
 *
 * - maxLigadas = floor(ramTotalMb / 350) com teto 6
 * - Semáforo de submit: 1 a cada 180-300s
 * - Antes de abrir: se lista do AdsPower >= 22, esperar um fechar
 * - Polling de jobs do SaaS a cada 5s
 */
import { readFileSync, existsSync, readdirSync, appendFileSync } from "fs";
import { join, resolve } from "path";
import { totalmem } from "os";
import { randomInt } from "crypto";
import { createHash } from "crypto";
import { novaConta } from "./fluxos/nova-conta.mjs";
import { contarPerfis, setApiKey } from "./lib/api.mjs";

const CONFIG_FILE = join(resolve("."), "config.json");
const SESSAO_DIR = join(resolve("."), "sessoes");
const LOG_FILE = join(resolve("."), "agente.log");

function logFile(msg) {
  const ts = new Date().toISOString();
  const line = `[${ts}] ${msg}\n`;
  try { appendFileSync(LOG_FILE, line); } catch {}
}

function loadConfig() {
  if (!existsSync(CONFIG_FILE)) {
    const msg = `Falta ${CONFIG_FILE} com { "token": "smag_...", "saasUrl": "https://scalemaster.tech" }`;
    console.error(`[supervisor] ${msg}`);
    logFile(`ERRO: ${msg}`);
    logFile("Aguardando 30s para tentar de novo...");
    return null;
  }
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, "utf-8"));
  } catch (err) {
    console.error(`[supervisor] config.json inválido: ${err.message}`);
    logFile(`ERRO: config.json inválido: ${err.message}`);
    return null;
  }
}

let config = loadConfig();
while (!config) {
  await new Promise((r) => setTimeout(r, 30000));
  config = loadConfig();
}

const TOKEN = config.token;
const SAAS_URL = config.saasUrl || "https://scalemaster.tech";
if (config.adsApiKey) {
  setApiKey(config.adsApiKey);
} else {
  logFile("AVISO: adsApiKey não encontrada no config.json — AdsPower pode rejeitar chamadas");
}

logFile(`Agente AdsPower v1.0.0`);
logFile(`token: ${TOKEN ? TOKEN.slice(0, 8) + "..." : "VAZIO"}`);
logFile(`SaaS: ${SAAS_URL}`);
const MEDIA_STORY = config.mediaStory || join(process.env.USERPROFILE || "", "Documents", "ScaleMaster", "midias", "story");
const MEDIA_PERFIL = config.mediaPerfil || join(process.env.USERPROFILE || "", "Documents", "ScaleMaster", "midias", "perfil");
const MAX_SLOTS = 22;

const ramTotalMb = Math.floor(totalmem() / 1024 / 1024);
const maxLigadas = Math.min(6, Math.floor(ramTotalMb / 350));
console.log(`[supervisor] RAM: ${ramTotalMb} MB, maxLigadas: ${maxLigadas}`);

let running = new Map(); // jobId -> Promise
let lastSubmitAt = 0;

function hashToken(t) {
  return createHash("sha256").update(t).digest("hex");
}

async function syncMedias() {
  const media = [];
  for (const [pasta, dir] of [["story", MEDIA_STORY], ["perfil", MEDIA_PERFIL]]) {
    try {
      const files = readdirSync(dir).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
      for (const f of files) {
        media.push({ pasta, name: f });
      }
    } catch {}
  }

  try {
    await fetch(`${SAAS_URL}/api/ads/midias`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ media }),
    });
  } catch (err) {
    console.error(`[supervisor] Sync midias falhou: ${err.message}`);
  }
}

async function fetchJobs() {
  try {
    const res = await fetch(`${SAAS_URL}/api/ads`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const jobs = [];
    for (const lote of data.lotes ?? []) {
      for (const perfil of lote.perfis ?? []) {
        if (perfil.jobStatus === "queued" && !running.has(perfil.jobId)) {
          jobs.push({ jobId: perfil.jobId, perfilId: perfil.id, lote });
        }
      }
    }
    return jobs;
  } catch (err) {
    console.error(`[supervisor] Fetch jobs falhou: ${err.message}`);
    return [];
  }
}

async function updateStatus(perfilId, status, motivo = null, adsPerfilId = null, username = null) {
  // O agente atualiza no banco via o sync ou diretamente pelo SaaS
  // decisão: por ora atualiza via fetch
  try {
    const body = { status, motivo };
    if (adsPerfilId) body.perfilId = adsPerfilId;
    if (username) body.username = username;
    await fetch(`${SAAS_URL}/api/ads/contas/${perfilId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });
  } catch {}
}

async function decryptInput(inputEnc) {
  // O agente precisa do ENCRYPTION_SECRET para decriptar o input
  // decisão: o supervisor faz um request de decrypt ao SaaS
  // Por segurança, o decrypt é feito localmente com a chave no config
  const key = config.encryptionSecret;
  if (!key) throw new Error("encryptionSecret não está no config.json");

  const crypto = await import("crypto");
  const parts = inputEnc.split(":");
  if (parts.length !== 3) throw new Error("Formato de criptografia inválido");
  const [ivB64, tagB64, encB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const enc = Buffer.from(encB64, "base64");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Formato inválido");
  const keyBuf = crypto.createHash("sha256").update(key).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  const decrypted = decipher.update(enc).toString("utf8") + decipher.final("utf8");
  return JSON.parse(decrypted);
}

async function runJob(jobInfo) {
  const { jobId, perfilId } = jobInfo;
  const ts = () => new Date().toISOString().slice(11, 23);

  // Obter o input (criptografado no job)
  let input;
  try {
    const res = await fetch(`${SAAS_URL}/api/ads`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const data = await res.json();
    let inputEnc = null;
    for (const lote of data.lotes ?? []) {
      for (const p of lote.perfis ?? []) {
        if (p.jobId === jobId) {
          // Preciso buscar o job diretamente
          break;
        }
      }
    }
    // decisão: buscar o input_enc do job direto não é exposto pela rota GET.
    // O agente manda o input no sync. Para simplificar, o input vem no lote.
    input = jobInfo.lote;
  } catch (err) {
    console.error(`[job:${jobId}] Falha ao obter input: ${err.message}`);
    return;
  }

  const log = (etapa, detalhe) => {
    console.log(`[${ts()}] [${jobId.slice(0, 8)}] ${etapa}: ${detalhe}`);
  };

  const waitContinue = (timeoutMs) => new Promise((resolve) => {
    const timeout = setTimeout(() => { clearInterval(poll); resolve(false); }, timeoutMs);
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`${SAAS_URL}/api/ads`, { headers: { Authorization: `Bearer ${TOKEN}` } });
        const data = await res.json();
        for (const lote of data.lotes ?? []) {
          for (const p of lote.perfis ?? []) {
            if (p.jobId === jobId && p.status === "conectando") {
              clearInterval(poll);
              clearTimeout(timeout);
              resolve(true);
              return;
            }
          }
        }
      } catch {}
    }, 3000);
  });

  const waitOtp = (timeoutMs) => new Promise((resolve) => {
    log("otp", "Aguardando código OTP do dashboard...");
    const timeout = setTimeout(() => { clearInterval(poll); resolve(null); }, timeoutMs);
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`${SAAS_URL}/api/ads`, { headers: { Authorization: `Bearer ${TOKEN}` } });
        const data = await res.json();
        for (const lote of data.lotes ?? []) {
          for (const p of lote.perfis ?? []) {
            if (p.jobId === jobId && p.status === "criando" && p.jobStatus === "running") {
              // Buscar o reply do job para extrair o OTP
              const jobRes = await fetch(`${SAAS_URL}/api/ads/jobs/${p.jobId}/reply`, {
                headers: { Authorization: `Bearer ${TOKEN}` },
              });
              if (jobRes.ok) {
                const jobData = await jobRes.json();
                const reply = jobData.reply || "";
                if (reply.startsWith("otp:")) {
                  clearInterval(poll);
                  clearTimeout(timeout);
                  const otp = reply.slice(4);
                  log("otp", `Código recebido: ${otp}`);
                  resolve(otp);
                  return;
                }
              }
            }
          }
        }
      } catch {}
    }, 3000);
  });

  // Verificar AdsPower antes de iniciar
  try {
    await contarPerfis();
  } catch (err) {
    log("adspower_offline", `AdsPower não responde: ${err.message.slice(0, 80)}`);
    logFile(`Job ${jobId.slice(0, 8)} adiado — AdsPower offline`);
    running.delete(jobId);
    return;
  }

  try {
    await novaConta({
      jobId,
      input: {
        proxy: input.proxies?.[0] ?? null,
        portalLink: input.portalLink,
        linkSaas: input.linkSaas,
        linkSuite: input.linkSuite,
        legendaSticker: input.legendaSticker,
        nomeDestaque: input.nomeDestaque,
        bio: input.bio,
      },
      sessaoDir: SESSAO_DIR,
      mediaDirs: { story: MEDIA_STORY, perfil: MEDIA_PERFIL },
      log,
      onStatus: (status, motivo, adsId, username) => updateStatus(perfilId, status, motivo, adsId, username),
      waitContinue,
      waitOtp,
    });
  } catch (err) {
    log("erro", err.message);
    const isConnectionError = err.message.includes("ECONNREFUSED") || err.message.includes("fetch failed");
    if (isConnectionError) {
      logFile(`Job ${jobId.slice(0, 8)} falhou por conexão — NÃO marcado como caída`);
    } else {
      await updateStatus(perfilId, "caida", err.message.slice(0, 200));
    }
  } finally {
    running.delete(jobId);
  }
}

async function tick() {
  await syncMedias();

  let count = 0;
  try {
    count = await contarPerfis();
  } catch (err) {
    logFile(`AdsPower offline (${err.message.slice(0, 80)}) — sem pegar jobs`);
    throw err;
  }
  if (count >= MAX_SLOTS) {
    return;
  }

  if (running.size >= maxLigadas) return;

  const now = Date.now();
  const cooldown = randomInt(180, 301) * 1000;
  if (now - lastSubmitAt < cooldown) return;

  const jobs = await fetchJobs();
  logFile(`tick: perfis=${count}, running=${running.size}, jobs=${jobs.length}`);
  if (!jobs.length) return;

  const job = jobs[0];
  logFile(`Pegando job ${job.jobId.slice(0, 8)} (perfil ${job.perfilId.slice(0, 8)})`);
  lastSubmitAt = Date.now();
  running.set(job.jobId, runJob(job));
}

async function main() {
  console.log(`[supervisor] Agente AdsPower v1.0.0`);
  console.log(`[supervisor] SaaS: ${SAAS_URL}`);
  console.log(`[supervisor] Story: ${MEDIA_STORY}`);
  console.log(`[supervisor] Perfil: ${MEDIA_PERFIL}`);
  console.log(`[supervisor] Sessões: ${SESSAO_DIR}`);

  let consecutiveErrors = 0;

  while (true) {
    try {
      await tick();
      consecutiveErrors = 0;
    } catch (err) {
      consecutiveErrors++;
      const msg = `tick falhou (${consecutiveErrors}x): ${err.message}`;
      console.error(`[supervisor] ${msg}`);
      logFile(msg);
      const backoff = Math.min(5000 * consecutiveErrors, 60000);
      await new Promise((r) => setTimeout(r, backoff));
      continue;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

main().catch((err) => {
  const msg = `Erro fatal: ${err.message}`;
  console.error(`[supervisor] ${msg}`);
  logFile(msg);
  logFile("Reiniciando em 10s...");
  setTimeout(() => main(), 10000);
});
