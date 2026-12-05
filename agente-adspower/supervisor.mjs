/**
 * Supervisor do agente AdsPower.
 *
 * Perfis pré-criados pelo usuário na UI do AdsPower.
 * O supervisor pega jobs do SaaS que já incluem o adsProfileId.
 *
 * - maxLigadas = floor(ramTotalMb / 350) com teto 6
 * - Semáforo de submit: 1 a cada 180-300s
 * - Polling de jobs do SaaS a cada 5s
 */
import { readFileSync, existsSync, readdirSync, appendFileSync } from "fs";
import { join, resolve } from "path";
import { totalmem } from "os";
import { randomInt } from "crypto";
import { createHash } from "crypto";
import { novaConta } from "./fluxos/nova-conta.mjs";
import { setApiKey, checkAlive, listarPerfis, listarPerfisAtivos, fecharPerfil, apagarPerfil } from "./lib/api.mjs";

const CONFIG_FILE = join(resolve("."), "config.json");
const SESSAO_DIR = join(resolve("."), "sessoes");
const LOG_FILE = join(resolve("."), "agente.log");

function maskEmail(msg) {
  return String(msg).replace(/\/\/[^/@]+@/g, "//***@");
}

function logFile(msg) {
  const ts = new Date().toISOString();
  const line = `[${ts}] ${maskEmail(msg)}\n`;
  try { appendFileSync(LOG_FILE, line); } catch {}
}

async function bootCleanup() {
  try {
    const data = await listarPerfisAtivos();
    const ativos = data?.list ?? data ?? [];
    if (!ativos.length) return;
    logFile(`Boot cleanup: ${ativos.length} perfil(s) ativo(s) sem job`);
    for (const p of ativos) {
      const userId = p.user_id || p.userId;
      if (!userId) continue;
      try { await fecharPerfil(userId); } catch {}
      logFile(`Boot cleanup: fechou ${userId}`);
    }
  } catch (err) {
    logFile(`Boot cleanup falhou: ${err.message}`);
  }
}

function loadConfig() {
  if (!existsSync(CONFIG_FILE)) {
    const msg = `Falta ${CONFIG_FILE} com { "token": "smag_...", "saasUrl": "https://scalemaster.tech", "adsApiKey": "..." }`;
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

// Guardar IP público do PC para a verificação de proxy
try {
  const ipRes = await fetch("https://ipinfo.io/json");
  const ipData = await ipRes.json();
  globalThis.__myPublicIp = ipData.ip || "";
  logFile(`IP público do PC: ${globalThis.__myPublicIp}`);
} catch (err) {
  globalThis.__myPublicIp = "";
  logFile(`Não conseguiu detectar IP público: ${err.message}`);
}

logFile(`Agente AdsPower v2.0.0`);
logFile(`token: ${TOKEN ? TOKEN.slice(0, 8) + "..." : "VAZIO"}`);
logFile(`SaaS: ${SAAS_URL}`);
const MEDIA_STORY = config.mediaStory || join(process.env.USERPROFILE || "", "Documents", "ScaleMaster", "midias", "story");
const MEDIA_PERFIL = config.mediaPerfil || join(process.env.USERPROFILE || "", "Documents", "ScaleMaster", "midias", "perfil");

const ramTotalMb = Math.floor(totalmem() / 1024 / 1024);
const maxLigadas = Math.min(6, Math.floor(ramTotalMb / 350));
console.log(`[supervisor] RAM: ${ramTotalMb} MB, maxLigadas: ${maxLigadas}`);

let running = new Map();
let lastSubmitAt = 0;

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

  let adsProfiles = [];
  try {
    const data = await listarPerfis(1, 100);
    adsProfiles = (data?.list ?? []).map((p) => ({
      id: p.user_id,
      serial: p.serial_number,
      name: p.name || "",
      remark: p.remark || "",
      group: p.group_name || "",
    }));
  } catch (err) {
    logFile(`Sync perfis AdsPower falhou: ${err.message}`);
  }

  try {
    await fetch(`${SAAS_URL}/api/ads/midias`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ media, adsProfiles }),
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
          jobs.push({
            jobId: perfil.jobId,
            perfilId: perfil.id,
            adsProfileId: perfil.adsProfileId,
            lote,
          });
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

async function runJob(jobInfo) {
  const { jobId, perfilId, adsProfileId } = jobInfo;
  const ts = () => new Date().toISOString().slice(11, 23);

  if (!adsProfileId) {
    logFile(`Job ${jobId.slice(0, 8)} sem adsProfileId — pulando`);
    running.delete(jobId);
    return;
  }

  const input = jobInfo.lote;

  const log = (etapa, detalhe) => {
    const msg = maskEmail(`[${ts()}] [${jobId.slice(0, 8)}] ${etapa}: ${detalhe}`);
    console.log(msg);
    logFile(msg);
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
              const jobRes = await fetch(`${SAAS_URL}/api/ads/jobs/${p.jobId}/reply`, {
                headers: { Authorization: `Bearer ${TOKEN}` },
              });
              if (jobRes.ok) {
                const jobData = await jobRes.json();
                const reply = jobData.reply || "";
                if (reply.startsWith("otp:")) {
                  clearInterval(poll);
                  clearTimeout(timeout);
                  resolve(reply.slice(4));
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
    await checkAlive();
  } catch (err) {
    log("adspower_offline", `AdsPower não responde: ${err.message.slice(0, 80)}`);
    logFile(`Job ${jobId.slice(0, 8)} adiado — AdsPower offline`);
    running.delete(jobId);
    return;
  }

  try {
    await novaConta({
      jobId,
      adsProfileId,
      input: {
        proxy: input.proxies?.[0] ?? null,
        portalLink: input.portalLink,
        codigoResgate: input.codigoResgate,
        linkSaas: input.linkSaas,
        linkSuite: input.linkSuite,
        linkSticker: input.linkSticker,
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

  // Verificar se AdsPower está online
  try {
    await checkAlive();
  } catch (err) {
    logFile(`AdsPower offline (${err.message.slice(0, 80)}) — sem pegar jobs`);
    throw err;
  }

  if (running.size >= maxLigadas) return;

  const now = Date.now();
  const cooldown = randomInt(180, 301) * 1000;
  if (now - lastSubmitAt < cooldown) return;

  const jobs = await fetchJobs();
  logFile(`tick: running=${running.size}, jobs=${jobs.length}`);
  if (!jobs.length) return;

  const job = jobs[0];
  logFile(`Pegando job ${job.jobId.slice(0, 8)} (perfil ${job.perfilId.slice(0, 8)}, ads=${job.adsProfileId})`);
  lastSubmitAt = Date.now();
  running.set(job.jobId, runJob(job));
}

async function main() {
  console.log(`[supervisor] Agente AdsPower v2.0.0`);
  console.log(`[supervisor] SaaS: ${SAAS_URL}`);
  console.log(`[supervisor] Story: ${MEDIA_STORY}`);
  console.log(`[supervisor] Perfil: ${MEDIA_PERFIL}`);
  console.log(`[supervisor] Sessões: ${SESSAO_DIR}`);

  await bootCleanup();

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
