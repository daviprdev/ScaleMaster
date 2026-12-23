/**
 * perfil.mjs — Cria, abre e fecha perfis do Chromium (patchright).
 *
 * Um user-data-dir por conta em ~/.agente-local/perfis/<conta_id>.
 * launchPersistentContext com proxy sticky, timezone/locale/geo, args antivazamento.
 * Suporta AGENTE_EXTENSAO_DIR para carregar extensão Chrome.
 * --touch-events=enabled para emulação mobile.
 */
import { chromium } from "patchright";
import path from "node:path";
import os from "node:os";
import { mkdirSync, existsSync } from "node:fs";
import { log } from "../sync.mjs";

const PERFIS_DIR = process.env.AGENTE_PERFIS_DIR || path.join(os.homedir(), ".agente-local", "perfis");
const EXTENSAO_DIR = process.env.AGENTE_EXTENSAO_DIR || "";

export function diretorioPerfil(contaId) {
  return path.join(PERFIS_DIR, contaId);
}

export async function abrirPerfil({ contaId, proxy, timezone, locale, geo, display }) {
  const userDataDir = diretorioPerfil(contaId);
  mkdirSync(userDataDir, { recursive: true });

  const proxyOpts = proxy
    ? { server: `${proxy.server ?? `http://${proxy.host ?? proxy.username_host}:${proxy.port ?? proxy.porta}`}` }
    : undefined;

  const args = [
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-blink-features=AutomationControlled",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-features=WebRtcHideLocalIpsWithMdns",
    "--disable-component-extensions-with-background-pages",
    "--disable-default-apps",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--touch-events=enabled",
  ];

  if (EXTENSAO_DIR && existsSync(EXTENSAO_DIR)) {
    args.push(`--disable-extensions-except=${EXTENSAO_DIR}`);
    args.push(`--load-extension=${EXTENSAO_DIR}`);
  } else {
    args.push("--disable-extensions");
  }

  const env = { ...process.env };
  if (display) env.DISPLAY = display;

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args,
    proxy: proxyOpts,
    timezoneId: timezone || "America/Sao_Paulo",
    locale: locale || "pt-BR",
    ...(geo ? { geolocation: geo, permissions: ["geolocation"] } : {}),
    viewport: { width: 412, height: 915 },
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    env,
    ignoreDefaultArgs: ["--enable-automation"],
    hasTouch: true,
    isMobile: true,
  });

  if (proxy?.username && proxy?.password) {
    context.on("page", (p) => {
      p.on("request", () => {});
    });
    await context.route("**/*", async (route) => {
      await route.continue();
    });
    context.setHTTPCredentials?.({ username: proxy.username, password: proxy.password });
  }

  const page = context.pages()[0] || (await context.newPage());

  log(`Perfil aberto: ${contaId.slice(0, 8)} (display: ${display ?? "default"})`);
  return { context, page };
}

export async function fecharPerfil(context, contaId) {
  try {
    await context.close();
    log(`Perfil fechado: ${contaId.slice(0, 8)}`);
  } catch (e) {
    log(`Erro ao fechar perfil ${contaId.slice(0, 8)}: ${e.message}`);
  }
}
