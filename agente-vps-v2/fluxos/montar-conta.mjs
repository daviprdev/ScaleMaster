/**
 * montar-conta.mjs — montagem pós-criação: story com link, destaque,
 * convite de teste Meta, conexão OAuth com o SaaS.
 *
 * Etapas:
 *   1. Story com sticker de link  →  2. Destaque
 *   3. Pedir convite de teste     →  4. Aceitar convite (Meta + IG)
 *   5. OAuth via link mágico      →  6. Arquivar configurações
 */
import { readFile } from "fs/promises";
import { join } from "path";
import {
  clickText, clickNextButton, dismissInterstitials,
  dismissCookieConsent, saveDebug, waitText,
} from "../lib/input.mjs";
import { sleep, randomDelay } from "../lib/util.mjs";
import { pickMedia } from "./criar-conta.mjs";
import { pedirConvite, waitContinue, updateStatus } from "../lib/sync.mjs";
import { executarTarefa } from "../lib/operador.mjs";

const NAV_TIMEOUT = 60000;
const D_MICRO = [80, 200];
const D_SMALL = [200, 500];
const D_MED = [500, 1200];
const D_LONG = [1500, 3000];

// ━━ Story com sticker de link ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
async function postarStory(page, storyFile, linkSticker, legendaSticker, debugDir, log) {
  log("story", "Iniciando upload de story");

  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(1500);
  await dismissInterstitials(page);

  // Botão "+" ou "Criar" no topo
  const createBtn = page.locator(
    '[aria-label="New post"], [aria-label="Nova publicação"], [aria-label="Create"], [aria-label="Criar"], svg[aria-label="New post"]',
  ).first();
  try {
    await createBtn.click({ timeout: 5000 });
  } catch {
    // Fallback: link direto
    await page.goto("https://www.instagram.com/create/story/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  }
  await sleep(1500);

  // Se abriu menu, clicar em Story
  await clickText(page, /^Story$/i, { timeout: 3000 });
  await sleep(1500);

  // Upload da mídia
  const fileInput = page.locator('input[type="file"][accept*="image"], input[type="file"][accept*="video"]').first();
  try {
    await fileInput.setInputFiles(storyFile);
    log("story_upload", storyFile);
  } catch {
    // Pode estar oculto, tentar forçar
    await page.evaluate(() => {
      const inp = document.querySelector('input[type="file"]');
      if (inp) inp.style.display = "block";
    });
    await fileInput.setInputFiles(storyFile);
    log("story_upload_force", storyFile);
  }
  await sleep(3000);
  await saveDebug(page, debugDir, "story-upload", log);

  // Sticker de link
  if (linkSticker) {
    log("sticker", "Adicionando sticker de link");

    // Botão de stickers (ícone de carinha / adesivos)
    const stickerBtn = page.locator(
      '[aria-label*="ticker"], [aria-label*="desivo"], [aria-label*="Sticker"], button:has(svg)',
    ).first();
    try {
      await stickerBtn.click({ timeout: 5000 });
      await sleep(1000);
    } catch {
      log("sticker_btn", "Botão de sticker não encontrado — tentando via teclado");
    }

    // Buscar "Link" na bandeja de stickers
    const linkOption = page.locator('text=/^Link$/i, [aria-label="Link"]').first();
    try {
      await linkOption.click({ timeout: 5000 });
      await sleep(1000);
    } catch {
      // Buscar no campo de pesquisa
      const searchSticker = page.locator('input[placeholder*="earch"], input[placeholder*="uscar"]').first();
      if (await searchSticker.isVisible().catch(() => false)) {
        await searchSticker.fill("Link");
        await sleep(800);
        await clickText(page, /^Link$/i, { timeout: 3000 });
        await sleep(1000);
      }
    }

    // Preencher URL
    const urlInput = page.locator('input[placeholder*="URL"], input[placeholder*="url"], input[name*="url"], input[type="url"]').first();
    if (await urlInput.isVisible().catch(() => false)) {
      await urlInput.fill(linkSticker);
      log("sticker_url", linkSticker);
      await sleep(500);
    }

    // Texto do sticker
    if (legendaSticker) {
      const textInput = page.locator(
        'input[placeholder*="ersonali"], input[placeholder*="ustom"], input[name*="text"], input[name*="label"]',
      ).first();
      if (await textInput.isVisible().catch(() => false)) {
        await textInput.fill(legendaSticker);
        await sleep(300);
      }
    }

    // Confirmar sticker
    await clickText(page, /^(Done|Concluído|Pronto|OK)$/i, { timeout: 3000 });
    await sleep(500);
  }

  await saveDebug(page, debugDir, "story-pronto", log);

  // Compartilhar
  const shared = await clickText(page, /^(Compartilhar|Share|Publicar|Enviar para|Share to your story)$/i, { timeout: 5000 });
  if (!shared) {
    await clickNextButton(page);
  }
  await sleep(3000);
  log("story_ok", "Story compartilhado");

  // Esperar confirmação
  await waitText(page, /story.*shared|story.*compartilhad|enviado|publicado/i, 10000);
  await saveDebug(page, debugDir, "story-compartilhado", log);
}

// ━━ Destaque ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
async function criarDestaque(page, nomeDestaque, debugDir, log) {
  log("destaque", `Criando destaque "${nomeDestaque}"`);

  // Ir ao perfil
  await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(1000);
  const username = await page.locator('input[name="username"]').inputValue().catch(() => "");
  if (username) {
    await page.goto(`https://www.instagram.com/${username}/`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  } else {
    await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    // Clicar no avatar do perfil
    const profileLink = page.locator('a[href*="/accounts/"], [aria-label="Profile"], [aria-label="Perfil"]').first();
    try { await profileLink.click({ timeout: 5000 }); } catch {}
  }
  await sleep(2000);
  await dismissInterstitials(page);

  // Botão "Novo" destaque (ícone +)
  const newHighlight = page.locator(
    '[aria-label*="ew highlight"], [aria-label*="ovo destaque"], [aria-label*="Add"], [aria-label*="Adicionar"]',
  ).first();
  try {
    await newHighlight.click({ timeout: 5000 });
    await sleep(2000);
  } catch {
    log("destaque_btn", "Botão de novo destaque não encontrado — tentando via stories archive");
    await page.goto("https://www.instagram.com/stories/highlights/create/", {
      waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
    });
    await sleep(2000);
  }

  await saveDebug(page, debugDir, "destaque-selecao", log);

  // Selecionar o story mais recente (geralmente já está selecionado ou é o primeiro)
  const storyThumb = page.locator('div[role="button"] img, button img, [role="checkbox"]').first();
  try {
    await storyThumb.click({ timeout: 5000 });
    await sleep(500);
  } catch {
    log("destaque_thumb", "Nenhum thumbnail para selecionar");
  }

  await clickNextButton(page);
  await sleep(1500);

  // Nome do destaque
  const nameInput = page.locator('input[placeholder*="ame"], input[placeholder*="ome"], input[name*="name"], input[name*="title"]').first();
  if (await nameInput.isVisible().catch(() => false)) {
    await nameInput.fill(nomeDestaque);
    await sleep(300);
  }

  await saveDebug(page, debugDir, "destaque-nome", log);

  // Concluir / Adicionar
  await clickText(page, /^(Adicionar|Add|Concluído|Done|Criar|Create)$/i, { timeout: 5000 });
  await sleep(2000);
  log("destaque_ok", `Destaque "${nomeDestaque}" criado`);
}

// ━━ Aceitar convite de teste Meta ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
async function aceitarConviteMeta(page, debugDir, log) {
  log("convite_meta", "Abrindo developers.facebook.com");

  await page.goto("https://developers.facebook.com/settings/", {
    waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
  });
  await sleep(3000);
  await dismissCookieConsent(page);
  await saveDebug(page, debugDir, "meta-settings", log);

  // Verificar se precisa login no Facebook
  const needsLogin = await page.locator('input[name="email"], input[name="pass"], button:has-text("Log In")').first().isVisible().catch(() => false);
  if (needsLogin) {
    log("convite_meta", "Facebook não logado — conta nova pode não ter FB vinculado; pulando aceitação via developers.facebook.com");
    return false;
  }

  // Procurar por convites pendentes / "Requests" / "Solicitações"
  const requestsLink = page.locator(
    'a:has-text("Requests"), a:has-text("Solicitações"), a:has-text("Pending"), a:has-text("Pendente")',
  ).first();
  try {
    await requestsLink.click({ timeout: 5000 });
    await sleep(2000);
  } catch {
    log("convite_meta", "Nenhum link de Requests encontrado — tentando Roles");
    const rolesLink = page.locator('a:has-text("Roles"), a:has-text("Funções")').first();
    try {
      await rolesLink.click({ timeout: 5000 });
      await sleep(2000);
    } catch {
      log("convite_meta", "Sem seção de Roles — verificando pela URL direta");
    }
  }

  await saveDebug(page, debugDir, "meta-requests", log);

  // Aceitar convite
  const acceptBtn = page.locator(
    'button:has-text("Accept"), button:has-text("Aceitar"), button:has-text("Confirm"), button:has-text("Confirmar")',
  ).first();
  try {
    await acceptBtn.click({ timeout: 5000 });
    await sleep(2000);
    log("convite_meta_ok", "Convite aceito no Meta Developers");
    await saveDebug(page, debugDir, "meta-aceito", log);
    return true;
  } catch {
    log("convite_meta", "Nenhum botão Accept encontrado");
    return false;
  }
}

// ━━ Aceitar convite no Instagram (manage_access) ━━━━━━━━━━━━━
async function aceitarConviteInstagram(page, debugDir, log) {
  log("convite_ig", "Abrindo instagram.com/accounts/manage_access/");

  await page.goto("https://www.instagram.com/accounts/manage_access/", {
    waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
  });
  await sleep(3000);
  await dismissInterstitials(page);
  await saveDebug(page, debugDir, "ig-manage-access", log);

  // Procurar convite pendente e aceitar
  const acceptBtn = page.locator(
    'button:has-text("Accept"), button:has-text("Aceitar"), button:has-text("Allow"), button:has-text("Permitir"), button:has-text("Confirm"), button:has-text("Confirmar")',
  ).first();
  try {
    await acceptBtn.click({ timeout: 5000 });
    await sleep(2000);
    log("convite_ig_ok", "Convite aceito no Instagram");
    await saveDebug(page, debugDir, "ig-aceito", log);
    return true;
  } catch {
    log("convite_ig", "Nenhum convite pendente em manage_access");
    return false;
  }
}

// ━━ OAuth: conectar ao SaaS via link mágico ━━━━━━━━━━━━━━━━━━
async function conectarOAuth(page, linkSaas, username, debugDir, log) {
  log("oauth", `Abrindo ${linkSaas}`);

  await page.goto(linkSaas, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await sleep(3000);
  await saveDebug(page, debugDir, "oauth-inicio", log);

  // Deve redirecionar para instagram.com/oauth/authorize
  // Verificar se está na tela de autorização do Instagram
  const url = page.url();
  if (url.includes("instagram.com") && (url.includes("oauth") || url.includes("authorize"))) {
    log("oauth_tela", "Tela de autorização do Instagram");
  }

  // "Continuar como..." ou "Continue as..."
  await clickText(page, /^(Continuar como|Continue as|Continuar)/i, { timeout: 5000 });
  await sleep(2000);

  // Verificar @ antes de Allow
  const bodyText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
  if (username && !bodyText.includes(username)) {
    log("oauth_conta_errada", `Esperava @${username} mas não encontrou na tela`);
  }

  // Allow / Permitir
  const allowed = await clickText(page, /^(Allow|Permitir|Authorize|Autorizar)$/i, { timeout: 10000 });
  if (!allowed) {
    // Tentar submit genérico
    await clickNextButton(page);
  }
  await sleep(5000);
  await saveDebug(page, debugDir, "oauth-pos-allow", log);

  // Esperar "Conta conectada" no SaaS
  const connected = await waitText(page, /conta conectada|account connected|sucesso|success/i, 15000);
  if (connected) {
    log("oauth_ok", "Conta conectada ao SaaS");
  } else {
    log("oauth_falha", "Texto de confirmação não encontrado");
    await saveDebug(page, debugDir, "oauth-sem-confirmacao", log);
  }

  return connected;
}

// ━━ Arquivar stories automaticamente ━━━━━━━━━━━━━━━━━━━━━━━━━
async function configurarArquivo(page, debugDir, log) {
  log("arquivo", "Configurando arquivamento automático");

  await page.goto("https://www.instagram.com/accounts/privacy_and_security/", {
    waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT,
  });
  await sleep(2000);

  // Procurar link de Story Settings / Configurações de story
  await clickText(page, /story.*settings|configurações.*story|arquivo.*story|story.*archive/i, { timeout: 5000 });
  await sleep(1500);

  // Ligar switches de arquivo se estiverem desligados
  const switches = page.locator('input[type="checkbox"], [role="switch"]');
  const count = await switches.count();
  for (let i = 0; i < count; i++) {
    const sw = switches.nth(i);
    const checked = await sw.evaluate((el) => {
      if (el.type === "checkbox") return el.checked;
      return el.getAttribute("aria-checked") === "true";
    }).catch(() => null);
    if (checked === false) {
      await sw.click();
      await sleep(500);
    }
  }

  log("arquivo_ok", "Arquivamento configurado");
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Orquestrador da montagem
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export async function montarConta({
  context, page, input, dados, debugDir, log,
  saasUrl, token, perfilId, jobId, mediaDirs,
}) {
  const {
    linkSticker, legendaSticker, nomeDestaque, linkSaas,
  } = input;

  // ── 1. Story com sticker de link ─────────────────────────────
  const storyFile = await pickMedia(mediaDirs?.story, false);
  if (storyFile) {
    try {
      await postarStory(page, storyFile, linkSticker, legendaSticker, debugDir, log);
    } catch (err) {
      log("story_erro", err.message?.slice(0, 80));
      await saveDebug(page, debugDir, "story-erro", log);
    }
  } else {
    log("story_skip", "Sem mídia de story disponível");
  }

  // ── 2. Destaque ──────────────────────────────────────────────
  if (nomeDestaque && storyFile) {
    try {
      await criarDestaque(page, nomeDestaque, debugDir, log);
    } catch (err) {
      log("destaque_erro", err.message?.slice(0, 80));
      await saveDebug(page, debugDir, "destaque-erro", log);
    }
  }

  // ── 3–4. Convite de teste ──────────────────────────────────────
  // Se app Live com instagram_business_basic aprovado: pula convite+aguardar
  const appLive = input.appMode === "live";
  if (appLive) {
    log("convite_skip", "App Live — pulando convite e aceitação, direto ao OAuth");
  } else {
    // Tentar enviar convite via operador (meta_convite)
    let conviteViaOperador = false;
    if (dados.username && input.metaAppId) {
      log("convite", "Enviando convite via operador (meta_convite)");
      const opRes = await executarTarefa("meta_convite", {
        username: dados.username,
        appId: input.metaAppId,
      }, input.operadorConfig || {}, log);

      if (opRes.ok) {
        conviteViaOperador = true;
        log("convite_operador_ok", `Convite enviado para @${dados.username}`);
      } else {
        log("convite_operador_falha", `${opRes.error?.slice(0, 80)} — caindo para manual`);
      }
    }

    if (!conviteViaOperador) {
      // Fallback manual: pedir convite ao SaaS e aguardar
      log("convite", "Pedindo convite de teste ao SaaS (manual)");
      await updateStatus(saasUrl, token, perfilId, "convite", null, dados.username);

      const conviteRes = await pedirConvite(saasUrl, token, perfilId);
      if (!conviteRes.ok) {
        log("convite_erro", conviteRes.error || "falha ao pedir convite");
      }

      log("convite_wait", "Aguardando sinal de continuar (até 15 min)");
      const podeConectar = await waitContinue(saasUrl, token, jobId, 15 * 60 * 1000);
      if (!podeConectar) {
        log("convite_timeout", "Timeout aguardando convite — tentando aceitar mesmo assim");
      }
    }

    // Aceitar convite — Meta Developers + Instagram
    try {
      await aceitarConviteMeta(page, debugDir, log);
    } catch (err) {
      log("convite_meta_erro", err.message?.slice(0, 80));
    }
    await randomDelay(...D_MED);

    try {
      await aceitarConviteInstagram(page, debugDir, log);
    } catch (err) {
      log("convite_ig_erro", err.message?.slice(0, 80));
    }
    await randomDelay(...D_MED);
  }

  // ── 5. OAuth — conectar ao SaaS via link mágico ──────────────
  await updateStatus(saasUrl, token, perfilId, "conectando");

  let oauthOk = false;
  try {
    oauthOk = await conectarOAuth(page, linkSaas, dados.username, debugDir, log);
  } catch (err) {
    log("oauth_erro", err.message?.slice(0, 80));
    await saveDebug(page, debugDir, "oauth-erro", log);
  }

  // ── 6. Configurar arquivamento ───────────────────────────────
  try {
    await configurarArquivo(page, debugDir, log);
  } catch (err) {
    log("arquivo_erro", err.message?.slice(0, 80));
  }

  return { oauthOk };
}
