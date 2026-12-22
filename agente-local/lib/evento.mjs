/**
 * evento.mjs — Registra passo + ms + print (bucket contas-telas) por passo.
 *
 * Manda o evento para o SaaS via POST /api/contas/agente/comandos/<id>/resultado
 * e faz upload do print no Supabase Storage bucket `contas-telas`.
 */
import { log } from "../sync.mjs";

export async function registrarEvento({ contaId, passo, ms, page, saasUrl, saasToken }) {
  let printUrl = null;

  // Captura print se page disponível
  if (page) {
    try {
      const png = await page.screenshot({ type: "png", fullPage: false, timeout: 10_000 });
      printUrl = await uploadPrint(png, contaId, passo, saasUrl, saasToken);
    } catch (e) {
      log(`[evento] print de ${passo} falhou: ${e.message}`);
    }
  }

  // Registra evento — o SaaS grava em contas_eventos
  try {
    await fetch(`${saasUrl}/api/contas/agente/evento`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${saasToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conta_id: contaId,
        passo,
        ms: ms ?? null,
        print_url: printUrl,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    log(`[evento] falha ao registrar ${passo}: ${e.message}`);
  }

  return { passo, ms, printUrl };
}

async function uploadPrint(png, contaId, passo, saasUrl, saasToken) {
  if (!png?.length) return null;

  const fileName = `${contaId}/${passo}-${Date.now()}.png`;

  try {
    const res = await fetch(`${saasUrl}/api/contas/agente/prints`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${saasToken}`,
        "Content-Type": "image/png",
        "X-Print-Path": fileName,
      },
      body: png,
      signal: AbortSignal.timeout(30_000),
    });

    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return data.url ?? null;
    }

    log(`[evento] upload de print ${passo}: ${res.status}`);
    return null;
  } catch (e) {
    log(`[evento] upload de print ${passo}: ${e.message}`);
    return null;
  }
}
