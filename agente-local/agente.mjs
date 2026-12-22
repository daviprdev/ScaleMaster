#!/usr/bin/env node
/**
 * agente-local — Agente de contas Instagram no PC do dono (WSL2).
 *
 *   node agente.mjs rodar          roda o agente com o token do .env
 *   node agente.mjs dry-run        abre 2 contas de teste: IG, health check, print, fecha
 *   node agente.mjs parar          para o agente rodando
 *
 * Sem dependências além de patchright e p-queue. Segurança: o servidor
 * só entrega comandos de kind conhecido; nada vindo dele vira terminal.
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { Sync, log } from "./sync.mjs";
import { Supervisor, calcularSlots } from "./supervisor.mjs";
import { executarComando } from "./worker.mjs";

const VERSAO = "0.1.0";
const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ARQ_PID = path.join(PASTA, "agente.pid");

// ── .env local ───────────────────────────────────────────────
function carregarEnv() {
  const envPath = path.join(PASTA, ".env.local");
  if (!existsSync(envPath)) return;
  const linhas = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const linha of linhas) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(linha);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

// ── instância única ──────────────────────────────────────────
function pidVivo(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function pidRodando() {
  try {
    const pid = Number(readFileSync(ARQ_PID, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 && pid !== process.pid && pidVivo(pid) ? pid : null;
  } catch { return null; }
}

function travarInstanciaUnica() {
  const outro = pidRodando();
  if (outro) {
    console.log(`O agente já está rodando (PID ${outro}). Para parar: node agente.mjs parar`);
    process.exit(0);
  }
  writeFileSync(ARQ_PID, String(process.pid));
  const soltar = () => {
    try { if (readFileSync(ARQ_PID, "utf8").trim() === String(process.pid)) unlinkSync(ARQ_PID); } catch {}
  };
  process.on("exit", soltar);
  for (const sinal of ["SIGINT", "SIGTERM"]) process.on(sinal, () => process.exit(0));
}

// ── rodar ────────────────────────────────────────────────────
async function rodar() {
  carregarEnv();

  const token = process.env.SCALEMASTER_AGENT_TOKEN;
  const agenteId = process.env.SCALEMASTER_AGENT_ID;
  const url = process.env.SCALEMASTER_URL || "https://scalemaster.tech";

  if (!token || !token.startsWith("smag_")) {
    console.log("SCALEMASTER_AGENT_TOKEN ausente ou inválido no .env.local.");
    console.log("Formato: smag_ seguido de 32+ caracteres.");
    process.exit(1);
  }
  if (!agenteId) {
    console.log("SCALEMASTER_AGENT_ID ausente no .env.local.");
    process.exit(1);
  }

  travarInstanciaUnica();

  // ulimit -n 65535 no supervisor do systemd/WSL
  try {
    const { execSync } = await import("node:child_process");
    execSync("ulimit -n 65535 2>/dev/null", { shell: "/bin/bash" });
  } catch {}

  const slotsEnv = Number(process.env.AGENTE_SLOTS);
  const slots = Number.isFinite(slotsEnv) && slotsEnv > 0 ? slotsEnv : calcularSlots();
  const intervaloMs = Number(process.env.AGENTE_INTERVALO_MS) || 240_000;

  log(`Agente Local ${VERSAO} iniciado (${os.hostname()}, ${slots} slots, intervalo ${Math.round(intervaloMs / 1000)}s)`);

  const supervisor = new Supervisor({
    slots,
    intervaloMs,
    onComando: (tarefa, ctx) => executarComando(tarefa, ctx, { saasUrl: url, saasToken: token }),
  });

  const sync = new Sync({ url, token, agenteId, slots, supervisor });

  process.on("SIGTERM", () => {
    log("SIGTERM recebido. Parando...");
    sync.parar();
    supervisor.parar();
  });
  process.on("SIGINT", () => {
    log("SIGINT recebido. Parando...");
    sync.parar();
    supervisor.parar();
  });

  await sync.loop();
}

// ── dry-run ──────────────────────────────────────────────────
async function dryRun() {
  carregarEnv();

  const token = process.env.SCALEMASTER_AGENT_TOKEN;
  const url = process.env.SCALEMASTER_URL || "https://scalemaster.tech";

  if (!token) {
    console.log("SCALEMASTER_AGENT_TOKEN ausente no .env.local.");
    process.exit(1);
  }

  log("dry-run: abre IG, health check, print da home, fecha");

  const { abrirPerfil, fecharPerfil } = await import("./lib/perfil.mjs");
  const { healthCheck } = await import("./lib/proxy.mjs");
  const { registrarEvento } = await import("./lib/evento.mjs");
  const { randomUUID } = await import("node:crypto");

  for (let i = 0; i < 2; i++) {
    const contaId = randomUUID();
    const display = `:${90 + i}`;
    const inicio = Date.now();

    log(`dry-run conta ${i + 1}/2 (${contaId.slice(0, 8)}, display ${display})`);

    let context = null;
    try {
      const perfil = await abrirPerfil({
        contaId,
        proxy: null,
        timezone: "America/Sao_Paulo",
        locale: "pt-BR",
        geo: null,
        display,
      });
      context = perfil.context;
      const page = perfil.page;

      // Health check (sem proxy, ipinfo direto)
      const hc = await healthCheck(page, { contaId, saasUrl: url, saasToken: token });
      log(`dry-run ${contaId.slice(0, 8)}: health check ${hc.ok ? "OK" : hc.erro}`);

      // Navega para o IG
      await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });

      // Print da home
      await registrarEvento({
        contaId,
        passo: "home",
        ms: Date.now() - inicio,
        page,
        saasUrl: url,
        saasToken: token,
      });

      log(`dry-run ${contaId.slice(0, 8)}: home OK (${Date.now() - inicio}ms)`);
    } catch (e) {
      log(`dry-run ${contaId.slice(0, 8)} falhou: ${e.message}`);
    } finally {
      if (context) await fecharPerfil(context, contaId);
    }
  }

  log("dry-run concluído.");
}

// ── CLI ──────────────────────────────────────────────────────
const [cmd] = process.argv.slice(2);

if (cmd === "parar") {
  const pid = pidRodando();
  if (!pid) { console.log("O agente não está rodando."); process.exit(0); }
  process.kill(pid);
  try { unlinkSync(ARQ_PID); } catch {}
  console.log(`Agente parado (PID ${pid}).`);
} else if (cmd === "dry-run") {
  dryRun().catch((e) => { log(`Erro: ${e.message}`); process.exit(1); });
} else {
  rodar().catch((e) => { log(`Erro: ${e.message}`); process.exit(1); });
}
