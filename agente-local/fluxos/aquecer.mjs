/**
 * fluxos/aquecer.mjs — Aquecimento de conta em 3 dias.
 *
 * D+1: 30s de scroll, 2 follows, 1 like
 * D+2: 1 story view, 1 like, bio se pendente
 * D+3: pronta
 *
 * Mesmo perfil, mesmo proxy, máximo 1×/dia.
 */
import { esperarSeletor, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";

export async function aquecer(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const dia = payload.dia ?? 1;
  log(`[aquecer] ${contaId.slice(0, 8)} dia ${dia}`);

  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await sleep(3000);

  // verificar se está logado
  const url = page.url();
  if (url.includes("/accounts/login") || url.includes("/login")) {
    await ev("aquecer_nao_logado");
    return { ok: false, erro: "TELA_DESCONHECIDA", dia };
  }

  if (dia === 1) {
    return await diaUm(page, contaId, ev);
  } else if (dia === 2) {
    return await diaDois(page, contaId, payload, ev);
  } else if (dia >= 3) {
    await ev("aquecer_pronta");
    log(`[aquecer] ${contaId.slice(0, 8)} pronta (D+${dia})`);
    return { ok: true, dia, pronta: true };
  }

  return { ok: true, dia };
}

async function diaUm(page, contaId, ev) {
  // 30s de scroll no feed
  const fimScroll = Date.now() + 30_000;
  while (Date.now() < fimScroll) {
    await page.mouse.wheel(0, 200 + Math.floor(Math.random() * 300));
    await sleep(1000 + Math.random() * 2000);
  }
  await ev("aquecer_scroll");

  // 2 follows em sugestões
  let follows = 0;
  try {
    const followBtns = await page.$$('button:has-text("Follow"), button:has-text("Seguir")');
    for (const btn of followBtns.slice(0, 2)) {
      try {
        await btn.click();
        follows += 1;
        await sleep(2000 + Math.random() * 3000);
      } catch {
        // botão pode ter sumido
      }
    }
  } catch {
    // sem sugestões
  }
  await ev("aquecer_follows");
  log(`[aquecer] ${contaId.slice(0, 8)} D+1: ${follows} follows`);

  // 1 like no feed
  try {
    const likeBtn = await page.waitForSelector('[aria-label="Like"], [aria-label="Curtir"], svg[aria-label="Like"]', { timeout: 5_000 });
    await likeBtn.click();
    await ev("aquecer_like");
  } catch {
    // sem posts no feed
  }

  return { ok: true, dia: 1, follows };
}

async function diaDois(page, contaId, payload, ev) {
  // 1 story view
  try {
    const storyRing = await page.waitForSelector('div[role="button"] canvas, [aria-label*="story"], [aria-label*="Story"]', { timeout: 10_000 });
    await storyRing.click();
    await sleep(5000);
    // fechar story
    await page.keyboard.press("Escape");
    await ev("aquecer_story");
    log(`[aquecer] ${contaId.slice(0, 8)} D+2: story view`);
  } catch {
    log(`[aquecer] ${contaId.slice(0, 8)} D+2: sem stories`);
  }

  // 1 like
  try {
    const likeBtn = await page.waitForSelector('[aria-label="Like"], [aria-label="Curtir"]', { timeout: 5_000 });
    await likeBtn.click();
    await ev("aquecer_like");
  } catch {
    // sem posts
  }

  // bio se pendente
  if (payload.bio_pendente) {
    try {
      await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: 15_000 });
      const bioInput = await esperarSeletor(page, 'textarea[id*="bio"], textarea[name*="bio"]', { timeout: 5_000 });
      await bioInput.fill(payload.bio_pendente);
      const submitBtn = await page.waitForSelector('button[type="submit"]', { timeout: 5_000 });
      await submitBtn.click();
      await sleep(2000);
      await ev("aquecer_bio");
    } catch (e) {
      log(`[aquecer] ${contaId.slice(0, 8)} D+2: bio falhou: ${e.message}`);
    }
  }

  return { ok: true, dia: 2 };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
