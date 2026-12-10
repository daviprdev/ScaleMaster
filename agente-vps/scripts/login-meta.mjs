#!/usr/bin/env node
/**
 * Login do operador no painel da Meta, no MESMO perfil persistente que a tarefa
 * meta-convite usa (/opt/scalemaster/otp/perfil, ver lib/otp.mjs). Roda uma vez
 * na VPS; a sessão fica no perfil e vale para os próximos convites.
 *
 * O navegador abre headless com DevTools em 127.0.0.1:9222 (só local). O dono
 * acessa pelo túnel SSH e digita o login na tela espelhada do chrome://inspect:
 *
 *   ssh -L 9222:127.0.0.1:9222 root@187.53.109.83 "cd /opt/scalemaster/agente-vps && node scripts/login-meta.mjs"
 *   Chrome do PC → chrome://inspect → Configure… → localhost:9222 → "inspect" na aba da Meta
 *
 * O script espera até 15 min pela sessão (cookie c_user) e fecha sozinho.
 * decisão: pare o agente durante o login (o perfil do Chromium não abre em dois processos).
 */
import path from "node:path";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PASTA = process.env.SCALEMASTER_OTP_DIR || "/opt/scalemaster/otp";
const PERFIL = path.join(PASTA, "perfil");
const LIMITE_MS = 15 * 60_000;

mkdirSync(PERFIL, { recursive: true });
const contexto = await chromium.launchPersistentContext(PERFIL, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=9222"],
});
const pagina = contexto.pages()[0] ?? (await contexto.newPage());
await pagina.goto("https://developers.facebook.com/apps/", { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
console.log("Navegador do operador aberto em 127.0.0.1:9222.");
console.log("No PC: chrome://inspect → Configure… → localhost:9222 → inspect → faça o login da Meta.");

const sessao = async () => (await contexto.cookies("https://www.facebook.com")).some((c) => c.name === "c_user");
const fim = Date.now() + LIMITE_MS;
let logado = false;
while (Date.now() < fim) {
  if (await sessao()) {
    logado = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 3000));
}
if (logado) {
  await pagina.goto("https://developers.facebook.com/apps/", { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await pagina.waitForTimeout(4000);
  console.log(`Sessão da Meta gravada no perfil (${PERFIL}). Página: ${pagina.url()}`);
} else {
  console.log("15 min sem login: nada gravado.");
}
await contexto.close();
process.exit(logado ? 0 : 1);
