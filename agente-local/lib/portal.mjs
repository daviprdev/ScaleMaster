/**
 * portal.mjs — Sessão do portal Gmail para OTP.
 *
 * Substitui email.mjs (IMAP). Cada conta recebe um codigo_portal único,
 * que abre uma sessão no portal e fornece um Gmail + código de confirmação.
 */
import { log } from "../sync.mjs";

const POLL_INTERVAL = 3_000;
const DEFAULT_TIMEOUT = 180_000;

export async function iniciarSessao(portalUrl, codigoPortal) {
  const url = `${portalUrl.replace(/\/+$/, "")}/api/sessao`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: codigoPortal }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      log(`[portal] iniciarSessao falhou ${res.status}: ${body.error ?? "sem mensagem"}`);
      return null;
    }

    const data = await res.json();
    log(`[portal] sessão iniciada: ${data.email} (session ${data.session_id?.slice(0, 8)})`);
    return { session_id: data.session_id, email: data.email };
  } catch (e) {
    log(`[portal] iniciarSessao exceção: ${e.message}`);
    return null;
  }
}

export async function lerGmail(portalUrl, sessionId) {
  const url = `${portalUrl.replace(/\/+$/, "")}/api/email?session_id=${sessionId}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const data = await res.json();
    return data.email ?? null;
  } catch {
    return null;
  }
}

export async function esperarCodigoConfirmacao(portalUrl, sessionId, timeout = DEFAULT_TIMEOUT) {
  const inicio = Date.now();
  const url = `${portalUrl.replace(/\/+$/, "")}/api/codigo?session_id=${sessionId}`;

  while (Date.now() - inicio < timeout) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const data = await res.json();
        if (data.codigo) {
          log(`[portal] código recebido: ${data.codigo.slice(0, 2)}***`);
          return data.codigo;
        }
      }
    } catch {
      // erro de rede, segue tentando
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
  }

  log("[portal] timeout esperando código de confirmação");
  return null;
}
