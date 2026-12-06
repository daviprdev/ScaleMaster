/**
 * nova-conta.mjs — orquestrador: lança contexto persistente Patchright,
 * roda criarConta → montarConta na mesma sessão, exporta cookies, envia dados.
 */
import { mkdir } from "fs/promises";
import { join, resolve } from "path";
import { chromium } from "patchright";
import { criarConta } from "./criar-conta.mjs";
import { montarConta } from "./montar-conta.mjs";
import { gerarFingerprint, carregarFingerprint, salvarFingerprint, perfilDir } from "../lib/perfil.mjs";
import { gerarScriptFingerprint } from "../lib/fingerprint.mjs";
import { alocarProxy, queimarProxy, testarProxyLinha, verificarIpNoBrowser } from "../lib/proxy.mjs";
import { updateStatus, enviarDadosConta } from "../lib/sync.mjs";
import { ts } from "../lib/util.mjs";

function mapErro(err) {
  const msg = err.message || "";

  // Captcha: terminal, descarta
  if (msg.includes("CAPTCHA")) return { status: "caida", motivo: "captcha", retry: false };

  // Challenge: marca e segue a próxima
  if (/CHALLENGE|checkpoint|suspicious/i.test(msg)) return { status: "caida", motivo: "challenge", retry: false };

  // Proxy ou rede: reagenda com nova sessão
  if (msg.includes("PROXY_MORTA")) return { status: "fila", motivo: "proxy_morta", retry: true };
  if (msg.includes("PROXY_ROTANDO")) return { status: "fila", motivo: "proxy_rotando", retry: true };
  if (msg.includes("PROXY_ESGOTADA")) return { status: "fila", motivo: "proxy_esgotada", retry: false };
  if (/net::|ERR_|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|PROXY_FAIL/.test(msg)) return { status: "fila", motivo: "rede", retry: true };

  // Timeout de seletor: uma nova tentativa, depois falha
  if (/timeout|Timeout exceeded/i.test(msg)) return { status: "fila", motivo: "timeout_seletor", retry: true };

  // Erros de fluxo — descarta
  if (msg.includes("OTP_TIMEOUT")) return { status: "caida", motivo: "otp_timeout", retry: false };
  if (msg.includes("EMAIL_EM_USO")) return { status: "caida", motivo: "email_em_uso", retry: false };
  if (msg.includes("PORTAL_SEM")) return { status: "caida", motivo: "portal_erro", retry: false };
  if (msg.includes("DIGITAR_FALHOU")) return { status: "caida", motivo: "digitar_falhou", retry: false };
  if (msg.includes("SIGNUP_SEM_FORMULARIO")) return { status: "caida", motivo: "signup_sem_formulario", retry: false };
  if (msg.includes("SESSAO_PERDIDA")) return { status: "caiu", motivo: "sessao_perdida", retry: false };

  // Operador errors (from operador.mjs)
  if (msg.includes("OPERADOR_DESLOGADO")) return { status: "fila", motivo: "operador_deslogado", retry: true };
  if (msg.includes("OPERADOR_LAYOUT")) return { status: "fila", motivo: "operador_layout", retry: true };

  return { status: "caida", motivo: msg.slice(0, 80), retry: false };
}

let slotCounter = 0;

export async function novaConta({
  jobId, perfilId, input, config, semaforo, log,
}) {
  const {
    saasUrl, token, proxyPool, headless, xvfbDisplay,
    codigoResgate, mediaPerfil, mediaStory,
    _proxyQueimadas: queimadas,
  } = config;

  const portalLink = input.portalLink || config.portalLink;
  const linkSaas = input.linkSaas || config.linkSaas;
  const linkSticker = input.linkSticker || config.linkSticker || null;
  const legendaSticker = input.legendaSticker || config.legendaSticker || null;
  const nomeDestaque = input.nomeDestaque || config.nomeDestaque || null;
  const bio = input.bio || config.bio || null;

  const profileDir = perfilDir(perfilId);
  const debugDir = join(profileDir, "debug");
  await mkdir(debugDir, { recursive: true });

  const mediaDirs = {
    perfil: mediaPerfil ? resolve(mediaPerfil) : null,
    story: mediaStory ? resolve(mediaStory) : null,
  };

  let fp = await carregarFingerprint(perfilId);
  if (!fp) {
    fp = gerarFingerprint(perfilId);
    await salvarFingerprint(perfilId, fp);
  }

  // ── Proxy estático: 1 linha = 1 conta ──────────────────────
  let proxy = null;
  let proxyTestIp = null;
  const MAX_PROXY_RETRIES = 3;

  if (proxyPool?.length && queimadas) {
    let found = false;
    for (let attempt = 0; attempt < MAX_PROXY_RETRIES; attempt++) {
      const alloc = alocarProxy(proxyPool, queimadas);
      if (!alloc) {
        throw new Error("PROXY_ESGOTADA");
      }
      const test = await testarProxyLinha(alloc.url, log);
      if (!test.ok) {
        log("proxy", `Linha ${alloc.index} morta (${test.error}) — queimando`);
        queimarProxy(alloc.parsed, queimadas);
        continue;
      }
      proxy = alloc.parsed;
      proxyTestIp = test.ip;
      queimarProxy(alloc.parsed, queimadas);
      found = true;

      if (test.warning === "PORT_ROTATIVO") {
        log("proxy", `Aviso: port rotativo em ${proxy.host}:${proxy.port}`);
      }
      break;
    }
    if (!found) {
      throw new Error("PROXY_MORTA");
    }
  }

  const proxyOpt = proxy
    ? {
        server: `${proxy.protocol || "http"}://${proxy.host}:${proxy.port}`,
        username: proxy.user,
        password: proxy.pass,
      }
    : undefined;

  const slot = slotCounter++;
  const col = slot % 3;
  const row = Math.floor(slot / 3);
  const grid = { x: col * 520, y: row * 420 };

  const fpScript = gerarScriptFingerprint(fp);

  const release = await semaforo.acquire();
  let context = null;
  let dados = null;

  try {
    log("launch", `Perfil ${perfilId.slice(0, 8)} | proxy ${proxy?.host || "sem"}:${proxy?.port || "—"} | IP teste ${proxyTestIp || "—"}`);
    await updateStatus(saasUrl, token, perfilId, "criando");

    const launchArgs = [
      "--disable-blink-features=AutomationControlled",
      "--disable-features=IsolateOrigins,site-per-process",
      "--no-first-run",
      "--no-default-browser-check",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--force-webrtc-ip-handling-policy",
      `--window-position=${grid.x},${grid.y}`,
    ];
    if (xvfbDisplay) launchArgs.push(`--display=${xvfbDisplay}`);

    context = await chromium.launchPersistentContext(profileDir, {
      headless: headless !== false,
      args: launchArgs,
      viewport: { width: fp.viewport.width, height: fp.viewport.height },
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      proxy: proxyOpt,
      ignoreHTTPSErrors: true,
    });

    // Derive UA from browser version for coherence
    if (!fp.userAgent) {
      const page0 = context.pages()[0] || await context.newPage();
      const realUA = await page0.evaluate(() => navigator.userAgent).catch(() => "");
      if (realUA) {
        fp.userAgent = realUA;
        await salvarFingerprint(perfilId, fp);
      }
    }

    await context.addInitScript(fpScript);

    const page = context.pages()[0] || await context.newPage();

    const ipCheck = await verificarIpNoBrowser(page, proxyTestIp, log);
    if (ipCheck.error === "PROXY_ROTANDO") {
      throw new Error("PROXY_ROTANDO");
    }
    if (!ipCheck.ok && proxy) {
      throw new Error("PROXY_MORTA");
    }

    // ── Criar conta ────────────────────────────────────────────
    dados = await criarConta({
      context, page, debugDir, log, mediaDirs,
      input: { portalLink, codigoResgate, bio },
    });
    log("conta_criada", `@${dados.username}`);

    // ── Montar conta ───────────────────────────────────────────
    const montagem = await montarConta({
      context, page, debugDir, log, mediaDirs,
      input: { linkSticker, legendaSticker, nomeDestaque, linkSaas },
      dados,
      saasUrl, token, perfilId, jobId,
    });

    // ── Exportar cookies ───────────────────────────────────────
    let cookies = [];
    try {
      cookies = await context.cookies();
    } catch {}

    // ── Enviar dados ao SaaS ───────────────────────────────────
    const finalStatus = montagem.oauthOk ? "conectada" : "convite";
    await updateStatus(saasUrl, token, perfilId, finalStatus, null, dados.username);

    const proxyStr = proxy ? `${proxy.host}:${proxy.port}:${proxy.user || ""}:${proxy.pass || ""}` : null;

    await enviarDadosConta(saasUrl, token, perfilId, {
      username: dados.username,
      password: dados.password,
      email: dados.email,
      totpSecret: dados.totpSecret,
      birthday: dados.birthday,
      nome: dados.nome,
      proxy: proxyStr,
      proxyIp: proxyTestIp || ipCheck.ip || null,
      fingerprint: fp,
      cookies: cookies.length > 0 ? JSON.stringify(cookies) : null,
      criadoEm: ts(),
    });

    log("fim", `@${dados.username} → ${finalStatus}`);
    return { ok: true, username: dados.username, status: finalStatus };

  } catch (err) {
    log("erro", err.message?.slice(0, 120));
    const mapped = mapErro(err);
    await updateStatus(saasUrl, token, perfilId, mapped.status, mapped.motivo, dados?.username);
    return { ok: false, error: err.message, ...mapped };

  } finally {
    slotCounter = Math.max(0, slotCounter - 1);
    if (context) {
      try { await context.close(); } catch {}
    }
    release();
  }
}
