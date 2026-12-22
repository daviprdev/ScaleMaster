/**
 * fluxos/perfil.mjs — Configura perfil: foto, bio, nome e link.
 *
 * Download da signed URL do pool de mídias, upload via seletor de arquivo do IG,
 * corte quando pedido, salva bio, nome e link da bio.
 */
import { esperarSeletor, esperarTexto, digitarComAtraso, dumpTela } from "../lib/tela.mjs";
import { registrarEvento } from "../lib/evento.mjs";
import { log } from "../sync.mjs";
import { writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const TIMEOUT_UPLOAD = 30_000;

export async function configurarPerfil(page, payload, { contaId, saasUrl, saasToken }) {
  const inicio = Date.now();
  const ev = (passo) => registrarEvento({ contaId, passo, ms: Date.now() - inicio, page, saasUrl, saasToken });

  const { midia_url, bio, nome, link_bio } = payload;

  // ── navegar para o perfil ─────────────────────────────────
  await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await ev("perfil_edit");
  await sleep(2000);

  // ── foto de perfil ────────────────────────────────────────
  if (midia_url) {
    try {
      // download da signed URL
      const tmpDir = path.join(os.tmpdir(), "agente-local-fotos");
      mkdirSync(tmpDir, { recursive: true });
      const fotoPath = path.join(tmpDir, `${contaId}.jpg`);

      const fotoRes = await fetch(midia_url, { signal: AbortSignal.timeout(30_000) });
      if (!fotoRes.ok) throw new Error(`Download falhou: ${fotoRes.status}`);
      const buffer = Buffer.from(await fotoRes.arrayBuffer());
      writeFileSync(fotoPath, buffer);

      // clicar no avatar / botão de trocar foto
      let fotoBtn = null;
      try {
        fotoBtn = await page.waitForSelector('button:has-text("Change profile photo"), button:has-text("Alterar foto do perfil"), [aria-label*="profile photo"], [aria-label*="foto do perfil"]', { timeout: 10_000 });
      } catch {
        // tentar clicar na imagem do avatar
        fotoBtn = await page.waitForSelector('img[alt*="profile"], img[alt*="perfil"], header img', { timeout: 5_000 });
      }
      await fotoBtn.click();
      await sleep(1000);

      // aguardar opção de upload
      let uploadBtn = null;
      try {
        uploadBtn = await page.waitForSelector('button:has-text("Upload Photo"), button:has-text("Carregar foto")', { timeout: 5_000 });
        await uploadBtn.click();
        await sleep(500);
      } catch {
        // pode já ter aberto o file chooser
      }

      // file chooser
      const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: TIMEOUT_UPLOAD }),
        // se não abriu ainda, tentar clicar de novo
        uploadBtn ? Promise.resolve() : page.click('input[type="file"]').catch(() => {}),
      ]);

      await fileChooser.setFiles(fotoPath);
      await sleep(3000);

      // se pediu corte, clicar em Done/Concluir
      try {
        const doneBtn = await page.waitForSelector('button:has-text("Done"), button:has-text("Concluir"), button:has-text("Save"), button:has-text("Salvar")', { timeout: 5_000 });
        await doneBtn.click();
        await sleep(2000);
      } catch {
        // sem corte — auto-salvou
      }

      // limpar arquivo temporário
      try { unlinkSync(fotoPath); } catch {}

      await ev("perfil_foto_ok");
      log(`[perfil] foto enviada para ${contaId.slice(0, 8)}`);
    } catch (e) {
      await ev("perfil_foto_falhou");
      log(`[perfil] foto falhou para ${contaId.slice(0, 8)}: ${e.message}`);
      return { ok: false, erro: "PERFIL_MIDIA_FALHOU" };
    }
  }

  // ── bio ───────────────────────────────────────────────────
  if (bio) {
    try {
      // navegar para edição se não está
      if (!page.url().includes("/accounts/edit")) {
        await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded", timeout: 15_000 });
        await sleep(1000);
      }

      const bioInput = await esperarSeletor(page, 'textarea[id*="bio"], textarea[name*="bio"], textarea[placeholder*="Bio"]', { timeout: 10_000 });
      await bioInput.fill("");
      await digitarComAtraso(page, bioInput.toString(), bio);
      await ev("perfil_bio");
    } catch (e) {
      log(`[perfil] bio falhou: ${e.message}`);
    }
  }

  // ── nome ──────────────────────────────────────────────────
  if (nome) {
    try {
      const nomeInput = await esperarSeletor(page, 'input[name="name"], input[name="fullName"], input[id*="name"]', { timeout: 5_000 });
      await nomeInput.fill("");
      await digitarComAtraso(page, nomeInput.toString(), nome);
      await ev("perfil_nome");
    } catch (e) {
      log(`[perfil] nome falhou: ${e.message}`);
    }
  }

  // ── link da bio ───────────────────────────────────────────
  if (link_bio) {
    try {
      const linkInput = await esperarSeletor(page, 'input[name="website"], input[name*="url"], input[placeholder*="Website"]', { timeout: 5_000 });
      await linkInput.fill("");
      await digitarComAtraso(page, linkInput.toString(), link_bio);
      await ev("perfil_link");
    } catch (e) {
      log(`[perfil] link falhou: ${e.message}`);
    }
  }

  // ── salvar ────────────────────────────────────────────────
  try {
    const submitBtn = await page.waitForSelector('button[type="submit"], button:has-text("Submit"), button:has-text("Enviar")', { timeout: 5_000 });
    await submitBtn.click();
    await sleep(3000);
    await ev("perfil_salvo");
  } catch (e) {
    log(`[perfil] submit falhou: ${e.message}`);
  }

  log(`[perfil] perfil configurado para ${contaId.slice(0, 8)}`);
  return { ok: true };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
