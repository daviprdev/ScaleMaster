#!/usr/bin/env node
/**
 * supervisor.mjs — loop principal do agente-vps-v2.
 *
 * Lê config.json, sincroniza com o SaaS a cada tick (5 s),
 * busca jobs na fila e lança novaConta com semáforo de concorrência + RAM guard.
 */
import { readFile } from "fs/promises";
import { resolve } from "path";
import { freemem } from "os";
import { Semaforo } from "./lib/semaforo.mjs";
import { syncComSaas, fetchJobs } from "./lib/sync.mjs";
import { carregarPool } from "./lib/proxy.mjs";
import { novaConta } from "./fluxos/nova-conta.mjs";
import { ts, sleep } from "./lib/util.mjs";

const CONFIG_PATH = resolve("config.json");
const TICK_MS = 5000;
const COOLDOWN_MS = 2000;

let running = true;

function log(tag, msg) {
  console.log(`[${ts()}] [${tag}] ${msg}`);
}

async function loadConfig() {
  const raw = await readFile(CONFIG_PATH, "utf-8");
  return JSON.parse(raw);
}

async function main() {
  log("boot", "agente-vps-v2 iniciando");

  const config = await loadConfig();
  const {
    token, saasUrl, maxContextos = 6, ramMinimaGb = 2,
    mediaPerfil, mediaStory,
  } = config;

  if (!token || !saasUrl) {
    log("erro", "token e saasUrl são obrigatórios em config.json");
    process.exit(1);
  }

  const proxyPool = await carregarPool(config.proxyPool);
  config.proxyPool = proxyPool;
  log("boot", `Proxies carregadas: ${proxyPool.length}`);

  const mediaDirs = {
    perfil: mediaPerfil ? resolve(mediaPerfil) : null,
    story: mediaStory ? resolve(mediaStory) : null,
  };

  const semaforo = new Semaforo(maxContextos, ramMinimaGb);
  const emAndamento = new Set();

  log("boot", `max=${maxContextos} | RAM mín=${ramMinimaGb} GB | saas=${saasUrl}`);

  while (running) {
    try {
      // Sync com o SaaS (heartbeat + lista de mídias)
      await syncComSaas(saasUrl, token, mediaDirs, maxContextos, log);

      // Buscar jobs na fila
      const jobs = await fetchJobs(saasUrl, token);
      const disponiveis = jobs.filter((j) => !emAndamento.has(j.perfilId));

      for (const job of disponiveis) {
        // Checar RAM antes de lançar
        const freeGb = freemem() / (1024 ** 3);
        if (freeGb < ramMinimaGb) {
          log("ram_guard", `${freeGb.toFixed(1)} GB livre < ${ramMinimaGb} GB — esperando`);
          break;
        }

        emAndamento.add(job.perfilId);

        const jobLog = (tag, msg) => log(`job:${job.perfilId.slice(0, 8)}:${tag}`, msg);

        // Lança em background (não aguarda)
        novaConta({
          jobId: job.jobId,
          perfilId: job.perfilId,
          input: job.lote,
          config,
          semaforo,
          log: jobLog,
        })
          .then((res) => {
            jobLog("resultado", res.ok ? `OK @${res.username}` : `FALHA ${res.motivo || res.error}`);
          })
          .catch((err) => {
            jobLog("crash", err.message?.slice(0, 100));
          })
          .finally(() => {
            emAndamento.delete(job.perfilId);
          });

        await sleep(COOLDOWN_MS);
      }
    } catch (err) {
      log("tick_erro", err.message?.slice(0, 100));
    }

    await sleep(TICK_MS);
  }
}

process.on("SIGINT", () => {
  log("shutdown", "SIGINT recebido — encerrando");
  running = false;
});
process.on("SIGTERM", () => {
  log("shutdown", "SIGTERM recebido — encerrando");
  running = false;
});

main().catch((err) => {
  log("fatal", err.stack || err.message);
  process.exit(1);
});
