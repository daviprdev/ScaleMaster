/**
 * nova-conta.mjs — orquestrador: criação + montagem no mesmo contexto Patchright.
 *
 * Um contexto persistente por conta, janela visível, proxy com sessão fixa,
 * fingerprint coerente. Fecha contexto sempre, inclusive em erro.
 */
import { chromium } from "patchright";
import { mkdir } from "fs/promises";
import { join, resolve } from "path";
import {
  carregarFingerprint, salvarFingerprint, salvarDados, perfilDir, gridPosition,
} from "../lib/perfil.mjs";
import { gerarScriptFingerprint } from "../lib/fingerprint.mjs";
import { parseProxy, paisConfig, verificarIpNoBrowser } from "../lib/proxy.mjs";
import { criarConta } from "./criar-conta.mjs";
import { montarConta } from "./montar-conta.mjs";
import { sleep, maskEmail } from "../lib/util.mjs";

const NAV_TIMEOUT = 60000;

export async function novaConta({ conta, proxyUrl, input, slotIndex, log: rawLog, onStatus }) {
  const debugDir = join(resolve("."), "debug", conta);
  await mkdir(debugDir, { recursive: true });

  const log = (etapa, msg) => rawLog(etapa, maskEmail(String(msg)));

  let context = null;

  try {
    // ── 1. Fingerprint ──────────────────────────────────────────
    const fp = await carregarFingerprint(conta);
    await salvarFingerprint(conta, fp);
    const fpScript = gerarScriptFingerprint(fp);

    // ── 2. Proxy ────────────────────────────────────────────────
    const proxyConfig = proxyUrl ? parseProxy(proxyUrl) : undefined;
    const pais = input.paisProxy || "BR";
    const { timezone, locale } = paisConfig(pais);

    // ── 3. Posição na grade ─────────────────────────────────────
    const pos = gridPosition(slotIndex);

    // ── 4. Lançar contexto persistente ──────────────────────────
    log("browser", `Abrindo contexto: ${conta} (slot ${slotIndex})`);
    const userDataDir = perfilDir(conta);
    await mkdir(userDataDir, { recursive: true });

    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      proxy: proxyConfig,
      viewport: { width: fp.viewport.width, height: fp.viewport.height },
      timezoneId: timezone,
      locale,
      args: [
        "--no-sandbox",
        "--disable-blink-features=AutomationControlled",
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
        `--lang=${locale}`,
        `--window-size=${fp.viewport.width},${fp.viewport.height}`,
        `--window-position=${pos.x},${pos.y}`,
      ],
      permissions: [],
      ignoreHTTPSErrors: true,
    });

    await context.addInitScript(fpScript);
    const page = context.pages()[0] || await context.newPage();

    // ── 5. Verificar IP ─────────────────────────────────────────
    if (proxyUrl) {
      const ipCheck = await verificarIpNoBrowser(page, null, log);
      if (!ipCheck.ok) {
        log("proxy_falha", "Não conseguiu verificar IP");
        onStatus("caida", "PROXY_FALHA");
        return;
      }
      // Guardar IP para verificação futura
      const ipInicial = ipCheck.ip;

      // Detectar IP próprio vs proxy
      try {
        const myIpRes = await fetch("https://ipinfo.io/json");
        const myIpData = await myIpRes.json();
        if (myIpData.ip === ipInicial) {
          log("proxy_proprio", `IP é o próprio PC: ${ipInicial}`);
          onStatus("caida", "PROXY_PROPRIO_IP");
          return;
        }
      } catch {}
    }

    onStatus("criando");

    // ── 6. Criar conta ──────────────────────────────────────────
    const resultado = await criarConta({
      context,
      page,
      input,
      debugDir,
      log,
      mediaDirs: { perfil: input.mediaPerfil, story: input.mediaStory },
    });

    log("criada", `@${resultado.username}`);
    onStatus("montando", null, resultado.username);

    // ── 7. Montar conta (mesmo contexto) ────────────────────────
    await montarConta({
      page,
      context,
      username: resultado.username,
      input,
      debugDir,
      log,
    });

    // ── 8. Cookies ──────────────────────────────────────────────
    const cookies = await context.cookies();
    const igCookies = cookies.filter((c) => c.domain?.includes("instagram"));

    // ── 9. Salvar dados ─────────────────────────────────────────
    const dados = {
      username: resultado.username,
      password: resultado.password,
      email: resultado.email,
      totpSecret: resultado.totpSecret,
      cookies: igCookies,
      proxy: proxyUrl,
      pais,
      criadoEm: new Date().toISOString(),
      nome: resultado.nome,
      birthday: resultado.birthday,
    };
    await salvarDados(conta, dados);
    log("dados", `Salvos em perfis/${conta}/dados.json`);

    onStatus("conectada", null, resultado.username);
    log("fim", `Fluxo completo: @${resultado.username}`);

    return dados;

  } catch (err) {
    log("erro", err.message);
    if (err.message === "CAPTCHA") {
      onStatus("challenge", "CAPTCHA");
    } else if (err.message.includes("CONEXAO_OUTRA_CONTA")) {
      onStatus("caida", "CONEXAO_OUTRA_CONTA");
    } else if (err.message.includes("net::") || err.message.includes("ECONNREFUSED")) {
      onStatus("reagendar", err.message.slice(0, 100));
    } else {
      onStatus("caida", err.message.slice(0, 200));
    }
    return null;
  } finally {
    if (context) {
      try { await context.close(); } catch {}
      context = null;
      log("cleanup", "Contexto fechado");
    }
  }
}
