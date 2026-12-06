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
import { syncComSaas, fetchJobs, sendProxyTestResults } from "./lib/sync.mjs";
import { carregarPool, alocarProxy, queimarProxy, parseProxyLine, testarProxyLinha } from "./lib/proxy.mjs";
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
  const proxyQueimadas = new Set();
  config._proxyQueimadas = proxyQueimadas;
  const proxyIntervaloMin = config.proxyIntervaloMin || 0;
  log("boot", `Proxies carregadas: ${proxyPool.length} (modo estático, intervalo ${proxyIntervaloMin}min)`);

  const mediaDirs = {
    perfil: mediaPerfil ? resolve(mediaPerfil) : null,
    story: mediaStory ? resolve(mediaStory) : null,
  };

  const semaforo = new Semaforo(maxContextos, ramMinimaGb);
  const emAndamento = new Set();

  log("boot", `max=${maxContextos} | RAM mín=${ramMinimaGb} GB | saas=${saasUrl}`);

  while (running) {
    try {
      // Sync com o SaaS (heartbeat + lista de mídias + proxy info)
      const proxyLivres = proxyPool.length - proxyQueimadas.size;
      const syncData = await syncComSaas(saasUrl, token, mediaDirs, maxContextos, log, {
        proxyTotal: proxyPool.length,
        proxyLivres: Math.max(0, proxyLivres),
        proxyIntervaloMin,
      });

      // ── Proxy test from dialog ──
      if (syncData.proxyTest && syncData.proxyTest.id && Array.isArray(syncData.proxyTest.lines)) {
        const { id: testId, lines } = syncData.proxyTest;
        log("proxy_test", `Testando ${lines.length} proxies (test=${testId.slice(0, 8)})`);
        const results = [];
        for (const line of lines) {
          const r = await testarProxyLinha(line, log);
          results.push({ line, ...r });
        }
        await sendProxyTestResults(saasUrl, token, testId, results);
        log("proxy_test", `Concluído: ${results.filter((r) => r.ok).length}/${results.length} vivas`);
      }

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

        // Checar proxy disponível (modo estático: 1 proxy = 1 conta)
        if (proxyPool.length > 0) {
          const proxyDisp = alocarProxy(proxyPool, proxyQueimadas);
          if (!proxyDisp) {
            log("proxy_pool", `Todas ${proxyPool.length} proxies queimadas — esperando`);
            break;
          }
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
