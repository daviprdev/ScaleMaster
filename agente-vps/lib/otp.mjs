import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { esperar } from "./processo.mjs";

/**
 * OTP do Instagram por navegador (Playwright headless, única dependência de
 * Playwright do projeto — decisão 06/12: o caminho das contas é redroid; o
 * navegador existe só para o portal de OTP).
 *
 * Tarefas:
 *   resgatar — abre o link do portal, digita o código de resgate, devolve o endereço
 *   otp      — lê o código do Instagram na caixa aberta
 *
 * Mutex global: um navegador de cada vez (RAM e portal). Perfil persistente
 * próprio (OTP_PERFIL), proxy fixa própria (config.otpProxy) — nunca a proxy de
 * uma conta. Erros nomeados: OTP_DESLOGADO (sessão do portal acabou) e
 * OTP_LAYOUT (tela diferente do esperado). Fallback manual: sem navegador
 * ou com esses erros, o fluxo pergunta o código na aba (como hoje).
 *
 * Estado de sessão: /opt/scalemaster/otp/sessao.json ({ email, expiraEm }).
 * Sem Playwright instalado (import falhou) tudo vira null: chamador cai no manual.
 */

const PASTA = process.env.SCALEMASTER_OTP_DIR || "/opt/scalemaster/otp";
const ARQ_SESSAO = path.join(PASTA, "sessao.json");
export const OTP_DESLOGADO = "OTP_DESLOGADO: a sessão do portal acabou, resgate de novo";
export const OTP_LAYOUT = "OTP_LAYOUT: a tela do portal não é a esperada";
export const SESSAO_MS = 20 * 60_000;

// O import falha onde não há Playwright: a chamada vira fallback manual.
let chromium = null;
try {
  ({ chromium } = await import("playwright"));
} catch {
  chromium = null;
}

/** Mutex global: um navegador de cada vez. */
let cadeia = Promise.resolve();
function comMutex(trabalho) {
  const vez = cadeia.then(trabalho, trabalho);
  cadeia = vez.catch(() => {});
  return vez;
}

function lerSessao() {
  try {
    const s = JSON.parse(readFileSync(ARQ_SESSAO, "utf8"));
    if (s && Date.parse(s.expiraEm) > Date.now() && typeof s.email === "string") return s;
  } catch {}
  return null;
}

function gravarSessao(sessao) {
  mkdirSync(PASTA, { recursive: true });
  writeFileSync(ARQ_SESSAO, JSON.stringify(sessao, null, 2), { mode: 0o600 });
}

function apagarSessao() {
  try {
    if (existsSync(ARQ_SESSAO)) writeFileSync(ARQ_SESSAO, "{}", { mode: 0o600 });
  } catch {}
}

export function sessaoViva() {
  return lerSessao();
}

/**
 * A URL é uma tela de login da Meta? facebook.com/login(.php), m.facebook.com/login,
 * business.facebook.com/business/loginpage (o painel de devs manda para lá desde 12/2026).
 * @param {string} url
 */
export function paginaDeLoginMeta(url) {
  try {
    const u = new URL(url);
    return /(^|\.)facebook\.com$/i.test(u.hostname) && /\/login(page)?(\b|\/|\.php|$)/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Playwright disponível nesta máquina? */
export function disponivel() {
  return lancador !== null;
}

/**
 * Item D (10/12): navegador por tarefa, nunca 24/7. Cada tarefa (portal_resgatar, portal_otp, meta_convite,
 * destaque-do-app) abre o contexto persistente no começo e fecha no `finally`, sempre. O perfil em disco
 * (login da Meta e do Instagram) fica; o processo não. Teto de 90 s por tarefa: estourou, fecha e falha
 * com OPERADOR_TIMEOUT.
 */
export const OPERADOR_TIMEOUT = "OPERADOR_TIMEOUT";
export const OPERADOR_TIMEOUT_MS = 90_000;
export const TAREFAS_OPERADOR = ["portal_resgatar", "portal_otp", "meta_convite", "destaque-do-app"];

// decisão: o lançador é trocável só para os testes (contexto falso); em produção é o chromium do Playwright.
let lancador = chromium ? (perfil, opcoes) => chromium.launchPersistentContext(perfil, opcoes) : null;
let vivos = 0;

/** Troca o lançador do contexto (testes). null volta ao Playwright. */
export function definirLancador(fn) {
  lancador = fn ?? (chromium ? (perfil, opcoes) => chromium.launchPersistentContext(perfil, opcoes) : null);
}

/** Contextos abertos agora (0 entre tarefas). */
export function contextosVivos() {
  return vivos;
}

/**
 * @template T
 * @param {{ tarefa: string, proxyUrl?: string, log?: (m: string) => void, timeoutMs?: number }} opcoes
 * @param {(contexto: any) => Promise<T>} trabalho
 * @returns {Promise<T>}
 */
export async function comNavegador({ tarefa, proxyUrl, log = () => {}, timeoutMs = OPERADOR_TIMEOUT_MS }, trabalho) {
  if (!lancador) throw new Error("Playwright não instalado nesta máquina");
  const limite = Math.min(timeoutMs, OPERADOR_TIMEOUT_MS);
  const perfil = path.join(PASTA, "perfil");
  mkdirSync(perfil, { recursive: true });
  const contexto = await lancador(perfil, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });
  vivos += 1;
  let relogio = null;
  let fechado = false;
  const fechar = async () => {
    if (fechado) return;
    fechado = true;
    vivos -= 1;
    await contexto.close().catch(() => {});
  };
  try {
    const andamento = Promise.resolve().then(() => trabalho(contexto));
    // O trabalho que perdeu a corrida para o relógio falha depois (contexto fechado): engole aqui.
    andamento.catch(() => {});
    const estouro = new Promise((_, falhar) => {
      relogio = setTimeout(() => {
        log(`${tarefa}: passou de ${Math.round(limite / 1000)} s, fechando o navegador`);
        falhar(new Error(`${OPERADOR_TIMEOUT}: ${tarefa} passou de ${Math.round(limite / 1000)} s`));
      }, limite);
    });
    return await Promise.race([andamento, estouro]);
  } finally {
    if (relogio) clearTimeout(relogio);
    await fechar();
  }
}

/** Seletor da caixa do endereço na página do portal; null = tela desconhecida. */
const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;

async function acharEmail(pagina) {
  const corpo = await pagina.locator("body").innerText({ timeout: 10_000 }).catch(() => null);
  if (!corpo) return null;
  const m = EMAIL_RE.exec(corpo);
  return m ? m[0] : null;
}

async function acharCodigo(pagina, { desde = 0 } = {}) {
  // O OTP do Instagram: 6 dígitos no corpo da mensagem (assunto "<n> is your Instagram code").
  const corpo = await pagina.locator("body").innerText({ timeout: 10_000 }).catch(() => null);
  if (!corpo) return null;
  const m = /\b(\d{6})\b/.exec(corpo);
  return m ? m[1] : null;
}

/**
 * Tarefa `resgatar`: abre o link do portal, cola o código de resgate e guarda
 * { email, expiraEm } na sessão. Devolve o endereço. Lança OTP_DESLOGADO (código
 * recusado) ou OTP_LAYOUT (página sem o form esperado).
 * @param {{ link: string, codigo: string, proxyUrl?: string, log?: (m: string) => void }} params
 */
export function resgatar(params) {
  return comMutex(() =>
    comNavegador({ ...params, tarefa: "portal_resgatar" }, async (contexto) => {
      const log = params.log ?? (() => {});
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      await pagina.goto(params.link, { waitUntil: "domcontentloaded", timeout: 30_000 });
      // Form de resgate: um input de texto e um botão de submit. Sem ele = OTP_LAYOUT.
      const campo = pagina.locator("input[type=text], input[type=password], input:not([type])").first();
      if (!(await campo.isVisible({ timeout: 10_000 }).catch(() => false))) {
        // Sessão anterior ainda viva na página? Vale: devolve o e-mail dela.
        const email = await acharEmail(pagina);
        if (email) {
          gravarSessao({ email, expiraEm: new Date(Date.now() + SESSAO_MS).toISOString() });
          return email;
        }
        throw new Error(OTP_LAYOUT);
      }
      await campo.fill(params.codigo);
      await pagina.keyboard.press("Enter");
      await esperar(3000);
      const email = await acharEmail(pagina);
      if (!email) {
        const corpo = await pagina.locator("body").innerText().catch(() => "");
        if (/invalid|expir|used|código/i.test(corpo)) throw new Error(OTP_DESLOGADO);
        throw new Error(OTP_LAYOUT);
      }
      gravarSessao({ email, expiraEm: new Date(Date.now() + SESSAO_MS).toISOString() });
      log(`otp: resgatado, endereço ${email}`);
      return email;
    })
  );
}

/**
 * Tarefa `otp`: lê o código do Instagram na caixa aberta (sessão viva).
 * Devolve o código ou null (nada chegou no tempo). Sessão morta = OTP_DESLOGADO.
 * @param {{ proxyUrl?: string, desde?: number, timeoutMs?: number, log?: (m: string) => void }} params
 */
export async function otp(params = {}) {
  if (!lerSessao()) throw new Error(OTP_DESLOGADO);
  const log = params.log ?? (() => {});
  const limite = Date.now() + (params.timeoutMs ?? 120_000);
  // decisão (10/12, item D): a espera longa vira rodadas de até 75 s, cada uma com o navegador aberto e
  // fechado (teto de 90 s por tarefa); entre rodadas o mutex fica livre para outras tarefas do operador.
  while (Date.now() < limite) {
    const janela = Math.min(OTP_RODADA_MS, limite - Date.now());
    const codigo = await comMutex(() =>
      comNavegador({ ...params, tarefa: "portal_otp" }, async (contexto) => {
        if (!lerSessao()) throw new Error(OTP_DESLOGADO);
        const fim = Date.now() + janela;
        const pagina = contexto.pages()[0] ?? (await contexto.newPage());
        // A sessão vive no perfil persistente: recarrega a página do portal sem resgatar de novo.
        if (params.link) await pagina.goto(params.link, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
        while (Date.now() < fim) {
          const achado = await acharCodigo(pagina, { desde: params.desde });
          if (achado) return achado;
          await pagina.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
          await esperar(5000);
        }
        return null;
      })
    );
    if (codigo) {
      log(`otp: código lido no navegador`);
      return codigo;
    }
  }
  return null;
}

/** Rodada de leitura do OTP: cabe no teto de 90 s com folga para abrir e fechar o navegador. */
export const OTP_RODADA_MS = 75_000;

/** Fecha a sessão gravada (usada quando o portal diz que ela acabou). */
export function encerrar() {
  apagarSessao();
}

/** Máscara boba do código para o log (6+ letras/dígitos viram SU****AY). */
export function mascararCodigo(codigo) {
  const c = String(codigo ?? "");
  if (c.length <= 4) return c ? "***" : "";
  return `${c.slice(0, 2)}${"*".repeat(Math.max(1, c.length - 4))}${c.slice(-2)}`;
}

/**
 * Tarefa `meta_convite`: pelo navegador do operador (perfil persistente próprio
 * do OTP), abre o painel da Meta (developers.facebook.com), vai no app `appId`,
 * procura o cartão de testadores e adiciona o `@` da conta como testador; tira
 * um screenshot da página de confirmação. Timeout 90 s (OPERADOR_TIMEOUT). Devolve
 * { resultado: string, print: string | null }. Falha com `OTP_LAYOUT` quando a
 * página não é a esperada (operador deslogou, mudou layout) — o chamador para
 * o job e pede ajuda ao dono. Sem Playwright = SEM_NAVEGADOR (fallback: o card
 * pede o convite manual).
 * @param {{ appId: string, usuario: string, timeoutMs?: number, log?: (m: string) => void }} params
 */
export function convidarTestador(params = {}) {
  const log = params.log ?? (() => {});
  const appId = String(params.appId ?? "");
  const usuario = String(params.usuario ?? "").replace(/^@/, "");
  const timeoutMs = Math.min(params.timeoutMs ?? OPERADOR_TIMEOUT_MS, OPERADOR_TIMEOUT_MS);
  if (!lancador) {
    log("meta_convite: Playwright não instalado — pede manual");
    throw new Error("SEM_NAVEGADOR");
  }
  return comMutex(() =>
    comNavegador({ log, tarefa: "meta_convite", timeoutMs }, async (contexto) => {
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      const url = `https://developers.facebook.com/apps/${encodeURIComponent(appId)}/roles/roles/`;
      log(`meta_convite: abrindo ${url}`);
      try {
        await pagina.goto(url, { waitUntil: "domcontentloaded", timeout: Math.min(30_000, timeoutMs) });
      } catch (e) {
        throw new Error(`OTP_LAYOUT: Meta recusou a página (${String(e?.message ?? e).slice(0, 80)})`);
      }
      // Print de qualquer saída (sucesso ou falha): sem ele a falha fica cega.
      const prints = path.join(PASTA, "prints");
      mkdirSync(prints, { recursive: true });
      const fotografar = async (tag) => {
        const arq = path.join(prints, `meta-convite-${tag}-${Date.now()}.png`);
        await pagina.screenshot({ path: arq, fullPage: false }).catch(() => {});
        return existsSync(arq) ? arq : null;
      };
      // Login do operador: a Meta manda para facebook.com/login… ou business.facebook.com/business/loginpage (10/12).
      if (paginaDeLoginMeta(pagina.url())) {
        const print = await fotografar("deslogado");
        throw new Error(`OTP_DESLOGADO: o painel da Meta pediu login no navegador do operador (${new URL(pagina.url()).hostname}); print ${print ?? "-"}`);
      }
      // Botão "Adicionar testadores"; layout real varia (en/pt, grafia). Quem mantém a tarefa aqui, ajusta.
      // decisão (10/12): waitFor de verdade — isVisible({ timeout }) não espera, falhava em 1 s.
      const botao = pagina.getByRole("button", { name: /adicionar testador|add testers?/i }).first();
      if (!(await botao.waitFor({ state: "visible", timeout: Math.min(20_000, timeoutMs) }).then(() => true, () => false))) {
        if (paginaDeLoginMeta(pagina.url())) throw new Error(`OTP_DESLOGADO: o painel da Meta pediu login no navegador do operador; print ${(await fotografar("deslogado")) ?? "-"}`);
        throw new Error(`OTP_LAYOUT: página do app não trouxe o botão de adicionar testadores (${pagina.url().slice(0, 120)}); print ${(await fotografar("layout")) ?? "-"}`);
      }
      await botao.click();
      const campo = pagina.locator("input[type=text], textarea").first();
      await campo.fill(usuario);
      await pagina.keyboard.press("Enter");
      await esperar(2000);
      const confirmar = pagina.getByRole("button", { name: /enviar|send|confirm|convidar|invite/i }).first();
      if (await confirmar.isVisible({ timeout: 5000 }).catch(() => false)) await confirmar.click();
      await esperar(2000);
      // Print no PASTA/prints (sempre: o chamador grava o caminho no andamento).
      const arquivo = await fotografar("ok");
      log(`meta_convite: @${usuario} enviado no app ${appId}; print em ${arquivo ?? "-"}`);
      return { resultado: `@${usuario} convidado no app ${appId}`, print: arquivo };
    })
  );
}

/** Item C.1: só o link permanente do Scale Master entra no destaque (igual a lib/producao/apps.ts). */
export const LINK_ADD_RE = /^https:\/\/scalemaster\.tech\/add\/[A-Za-z0-9_-]{8,120}$/;
export const DESTAQUE_APP_FALHOU = "DESTAQUE_APP_FALHOU";

/**
 * Tarefa `destaque-do-app` (item C.2): no navegador do operador, logado no Instagram da conta hospedeira
 * (`perfil`), publica um story com o sticker de link para `link` e coloca no destaque `nomeDestaque`
 * (junta ao de mesmo nome ou cria). Print por passo em PASTA/prints (destaque-<passo>-<ts>.png).
 * Erros: OPERADOR_DESLOGADO_IG (sem sessão do Instagram), DESTAQUE_CONTA_ERRADA (logado em outro @),
 * DESTAQUE_APP_FALHOU (Instagram recusou), OPERADOR_TIMEOUT (90 s).
 * @param {{ perfil: string, nomeDestaque: string, link: string, log?: (m: string) => void }} params
 * @param {{ script?: (pedido: any) => Promise<any> }} [deps]
 */
export async function publicarDestaqueDoApp(params, deps = {}) {
  const log = params.log ?? (() => {});
  const perfil = String(params.perfil ?? "").trim().replace(/^@/, "").toLowerCase();
  const titulo = String(params.nomeDestaque ?? "").trim();
  const link = String(params.link ?? "").trim();
  if (!perfil || !titulo) throw new Error(`${DESTAQUE_APP_FALHOU}: faltou o perfil hospedeiro ou o nome do destaque`);
  if (!LINK_ADD_RE.test(link)) throw new Error(`${DESTAQUE_APP_FALHOU}: link fora do formato permanente https://scalemaster.tech/add/<token>`);
  if (!lancador) throw new Error("SEM_NAVEGADOR");
  const script = deps.script ?? (await import("./destaque-web.mjs")).scriptDaPagina;
  return comMutex(() =>
    comNavegador({ log, tarefa: "destaque-do-app" }, async (contexto) => {
      const pagina = contexto.pages()[0] ?? (await contexto.newPage());
      const prints = [];
      const pasta = path.join(PASTA, "prints");
      mkdirSync(pasta, { recursive: true });
      const fotografar = async (tag) => {
        const arq = path.join(pasta, `destaque-${tag}-${Date.now()}.png`);
        await pagina.screenshot({ path: arq, fullPage: false }).catch(() => {});
        if (existsSync(arq)) prints.push(arq);
        log(`destaque-do-app: ${tag} (print ${existsSync(arq) ? arq : "-"})`);
      };
      const falhar = async (tag, mensagem) => {
        await fotografar(tag);
        const e = new Error(mensagem);
        e.prints = prints;
        return e;
      };

      await pagina.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });
      await fotografar("1-abrir");
      let sessao;
      try {
        sessao = await pagina.evaluate(script, { passo: "sessao" });
      } catch (e) {
        throw await falhar("1-deslogado", String(e.message).includes("OPERADOR_DESLOGADO_IG") ? String(e.message) : `OPERADOR_DESLOGADO_IG: ${e.message}`);
      }
      if (String(sessao?.username ?? "").toLowerCase() !== perfil) {
        throw await falhar("2-conta-errada", `DESTAQUE_CONTA_ERRADA: o navegador do operador está no @${sessao?.username || "?"}, o app pede @${perfil}`);
      }
      await fotografar("2-sessao");

      let story;
      try {
        story = await pagina.evaluate(script, { passo: "story", link });
      } catch (e) {
        throw await falhar("3-story-recusado", `${DESTAQUE_APP_FALHOU}: story recusado (${e.message})`);
      }
      log(`destaque-do-app: story ${story.mediaId} no ar${story.linkOk ? " com o link" : " (o Instagram não ecoou o link)"}`);
      await pagina.goto(`https://www.instagram.com/stories/${perfil}/`, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
      await esperar(2500);
      await fotografar("3-story");

      await esperar(4000);
      let destaque;
      try {
        destaque = await pagina.evaluate(script, { passo: "destaque", titulo, mediaId: story.mediaId });
      } catch (e) {
        throw await falhar("4-destaque-recusado", `${DESTAQUE_APP_FALHOU}: destaque recusado (${e.message})`);
      }
      await pagina.goto(`https://www.instagram.com/${perfil}/`, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
      await esperar(2500);
      await fotografar("4-destaque");
      const resultado = `story ${story.mediaId} ${destaque.acao === "criado" ? "em destaque novo" : "juntado ao destaque"} "${destaque.titulo}" de @${perfil}`;
      log(`destaque-do-app: ${resultado}`);
      return { resultado, mediaId: story.mediaId, linkOk: story.linkOk, destaque, prints };
    })
  );
}
