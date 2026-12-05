/**
 * Supervisor do agente-win.
 *
 * Worker local Windows com Patchright. Perfil isolado por conta,
 * proxy com sessão fixa, fingerprint coerente, janela visível.
 * Semáforo 10, guarda de RAM 3 GB.
 */
import { readFileSync, existsSync, appendFileSync } from "fs";
import { join, resolve } from "path";
import { totalmem } from "os";
import { randomInt } from "crypto";
import { Semaforo } from "./lib/semaforo.mjs";
import { proxyDoPool } from "./lib/proxy.mjs";
import { syncComSaas, fetchJobs, updateStatus, enviarDadosConta } from "./lib/sync.mjs";
import { novaConta } from "./fluxos/nova-conta.mjs";
import { maskEmail, ts } from "./lib/util.mjs";

const CONFIG_FILE = join(resolve("."), "config.json");
const LOG_FILE = join(resolve("."), "agente.log");

function logFile(msg) {
  const line = `[${new Date().toISOString()}] ${maskEmail(msg)}\n`;
  try { appendFileSync(LOG_FILE, line); } catch {}
  console.log(line.trimEnd());
}

function loadConfig() {
  if (!existsSync(CONFIG_FILE)) {
    logFile("ERRO: Falta config.json — copie config.exemplo.json e edite");
    return null;
  }
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, "utf-8"));
  } catch (err) {
    logFile(`ERRO: config.json inválido: ${err.message}`);
    return null;
  }
}

let config = loadConfig();
while (!config) {
  logFile("Aguardando config.json válido (30 s)...");
  await new Promise((r) => setTimeout(r, 30000));
  config = loadConfig();
}

const TOKEN = config.token;
const SAAS_URL = config.saasUrl || "https://scalemaster.tech";
const PROXY_POOL = config.proxyPool || [];
const MAX_CONTEXTOS = config.maxContextos || 10;
const RAM_MINIMA_GB = config.ramMinimaGb || 3;
const MEDIA_DIRS = {
  story: config.mediaStory || join(resolve("."), "midias", "story"),
  perfil: config.mediaPerfil || join(resolve("."), "midias", "perfil"),
};

const semaforo = new Semaforo(MAX_CONTEXTOS, RAM_MINIMA_GB);
const running = new Map();
let slotCounter = 0;

logFile(`Agente Win v1.0.0`);
logFile(`token: ${TOKEN ? TOKEN.slice(0, 8) + "..." : "VAZIO"}`);
logFile(`SaaS: ${SAAS_URL}`);
logFile(`Proxy pool: ${PROXY_POOL.length} entrada(s)`);
logFile(`Max contextos: ${MAX_CONTEXTOS}, RAM mínima: ${RAM_MINIMA_GB} GB`);
logFile(`RAM total: ${Math.floor(totalmem() / 1024 / 1024)} MB`);
logFile(`Story: ${MEDIA_DIRS.story}`);
logFile(`Perfil: ${MEDIA_DIRS.perfil}`);

async function runJob(jobInfo) {
  const { jobId, perfilId, lote } = jobInfo;
  const contaId = `conta_${jobId.slice(0, 8)}_${Date.now().toString(36)}`;
  const slot = slotCounter++;

  const proxyUrl = proxyDoPool(PROXY_POOL, contaId);
  if (!proxyUrl && PROXY_POOL.length > 0) {
    logFile(`Job ${jobId.slice(0, 8)}: sem proxy disponível`);
    return;
  }

  const log = (etapa, msg) => {
    const line = `[${ts()}] [${jobId.slice(0, 8)}] ${etapa}: ${msg}`;
    logFile(line);
  };

  const onStatus = (status, motivo, username) => {
    updateStatus(SAAS_URL, TOKEN, perfilId, status, motivo, username);
  };

  await semaforo.adquirir();
  log("inicio", `Slot ${slot}, proxy: ${proxyUrl ? "sim" : "sem"}`);

  try {
    const dados = await novaConta({
      conta: contaId,
      proxyUrl,
      input: {
        portalLink: lote.portalLink,
        codigoResgate: lote.codigoResgate,
        linkSaas: lote.linkSaas || config.linkSaas,
        linkSticker: lote.linkSticker || config.linkSticker,
        legendaSticker: lote.legendaSticker || config.legendaSticker,
        nomeDestaque: lote.nomeDestaque || config.nomeDestaque,
        bio: lote.bio || config.bio,
        perfilAlvo: lote.perfilAlvo || config.perfilAlvo,
        paisProxy: lote.paisProxy || "BR",
        mediaPerfil: MEDIA_DIRS.perfil,
        mediaStory: MEDIA_DIRS.story,
      },
      slotIndex: slot % MAX_CONTEXTOS,
      log,
      onStatus,
    });

    if (dados) {
      await enviarDadosConta(SAAS_URL, TOKEN, perfilId, {
        username: dados.username,
        password: dados.password,
        totpSecret: dados.totpSecret,
        cookies: dados.cookies,
        proxy: proxyUrl,
        pais: dados.pais,
      });
    }
  } finally {
    semaforo.liberar();
    running.delete(jobId);
  }
}

async function tick() {
  await syncComSaas(SAAS_URL, TOKEN, MEDIA_DIRS, MAX_CONTEXTOS, logFile);

  if (semaforo.corrente >= MAX_CONTEXTOS) return;
  if (!semaforo.ramOk()) {
    logFile(`RAM insuficiente: ${Math.floor(semaforo.ramLivre() / 1024 / 1024)} MB livre`);
    return;
  }

  const jobs = await fetchJobs(SAAS_URL, TOKEN);
  const novos = jobs.filter((j) => !running.has(j.jobId));
  logFile(`tick: running=${running.size}/${MAX_CONTEXTOS}, jobs=${novos.length}, RAM livre=${Math.floor(semaforo.ramLivre() / 1024 / 1024)} MB`);

  if (!novos.length) return;

  const job = novos[0];
  logFile(`Pegando job ${job.jobId.slice(0, 8)}`);
  running.set(job.jobId, true);
  runJob(job).catch((err) => logFile(`Job ${job.jobId.slice(0, 8)} erro: ${err.message}`));
}

async function main() {
  logFile("Agente Win iniciado");
  let consecutiveErrors = 0;

  while (true) {
    try {
      await tick();
      consecutiveErrors = 0;
    } catch (err) {
      consecutiveErrors++;
      logFile(`tick falhou (${consecutiveErrors}x): ${err.message}`);
      const backoff = Math.min(5000 * consecutiveErrors, 60000);
      await new Promise((r) => setTimeout(r, backoff));
      continue;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

main().catch((err) => {
  logFile(`Erro fatal: ${err.message}`);
  logFile("Reiniciando em 10 s...");
  setTimeout(() => main(), 10000);
});
