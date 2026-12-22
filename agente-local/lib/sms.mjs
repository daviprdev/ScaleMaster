/**
 * sms.mjs — Interface de SMS para OTP (5sim e SMS-Activate).
 *
 * Compra número, faz polling de 5s, timeout 180s, devolve número no cancelamento.
 * SMS_PROVIDER=5sim|sms-activate, SMS_API_KEY obrigatório.
 */
import { log } from "../sync.mjs";

const POLL_INTERVAL = 5_000;
const DEFAULT_TIMEOUT = 180_000;
const COUNTRY_ID_BR_5SIM = "16";
const COUNTRY_ID_BR_SMSACTIVATE = "73";

export async function comprarNumero(pais = "br") {
  const provider = (process.env.SMS_PROVIDER || "5sim").toLowerCase();
  const apiKey = process.env.SMS_API_KEY;
  if (!apiKey) throw new Error("SMS_API_KEY não configurada");

  if (provider === "5sim") return comprar5sim(apiKey, pais);
  if (provider === "sms-activate") return comprarSmsActivate(apiKey, pais);
  throw new Error(`SMS_PROVIDER desconhecido: ${provider}`);
}

export async function obterOtpSms(id, timeout = DEFAULT_TIMEOUT) {
  const provider = (process.env.SMS_PROVIDER || "5sim").toLowerCase();
  const apiKey = process.env.SMS_API_KEY;
  if (!apiKey) throw new Error("SMS_API_KEY não configurada");

  if (provider === "5sim") return pollar5sim(apiKey, id, timeout);
  if (provider === "sms-activate") return pollarSmsActivate(apiKey, id, timeout);
  throw new Error(`SMS_PROVIDER desconhecido: ${provider}`);
}

export async function cancelarNumero(id) {
  const provider = (process.env.SMS_PROVIDER || "5sim").toLowerCase();
  const apiKey = process.env.SMS_API_KEY;
  if (!apiKey) return;

  try {
    if (provider === "5sim") {
      await fetch(`https://5sim.net/v1/user/cancel/${id}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
    } else if (provider === "sms-activate") {
      await fetch(`https://api.sms-activate.org/stubs/handler_api.php?api_key=${apiKey}&action=setStatus&id=${id}&status=8`, {
        signal: AbortSignal.timeout(10_000),
      });
    }
    log(`[sms] número ${id} cancelado`);
  } catch (e) {
    log(`[sms] erro ao cancelar ${id}: ${e.message}`);
  }
}

// ── 5sim ─────────────────────────────────────────────────────

async function comprar5sim(apiKey, pais) {
  const countryId = pais === "br" ? "brazil" : pais;
  const res = await fetch(`https://5sim.net/v1/user/buy/activation/${countryId}/any/instagram`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`5sim compra falhou (${res.status}): ${body}`);
  }

  const data = await res.json();
  log(`[sms] 5sim número comprado: ${data.phone} (id ${data.id})`);
  return { id: data.id, phone: data.phone, provider: "5sim" };
}

async function pollar5sim(apiKey, id, timeout) {
  const inicio = Date.now();
  while (Date.now() - inicio < timeout) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));

    const res = await fetch(`https://5sim.net/v1/user/check/${id}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) continue;
    const data = await res.json();

    if (data.sms?.length > 0) {
      const codigo = data.sms[0].code;
      log(`[sms] 5sim OTP recebido: ${codigo?.slice(0, 2)}***`);
      return codigo;
    }

    if (data.status === "CANCELED" || data.status === "TIMEOUT") {
      log(`[sms] 5sim status ${data.status}`);
      return null;
    }
  }

  log("[sms] 5sim polling timeout");
  return null;
}

// ── SMS-Activate ─────────────────────────────────────────────

async function comprarSmsActivate(apiKey, pais) {
  const countryId = pais === "br" ? COUNTRY_ID_BR_SMSACTIVATE : "0";
  const res = await fetch(
    `https://api.sms-activate.org/stubs/handler_api.php?api_key=${apiKey}&action=getNumber&service=ig&country=${countryId}`,
    { signal: AbortSignal.timeout(15_000) }
  );

  const text = await res.text();
  // formato: ACCESS_NUMBER:ID:PHONE
  if (!text.startsWith("ACCESS_NUMBER")) {
    throw new Error(`sms-activate compra falhou: ${text}`);
  }

  const partes = text.split(":");
  const id = partes[1];
  const phone = partes[2];
  log(`[sms] sms-activate número comprado: ${phone} (id ${id})`);
  return { id, phone, provider: "sms-activate" };
}

async function pollarSmsActivate(apiKey, id, timeout) {
  const inicio = Date.now();

  // primeiro, marcar como "esperando SMS"
  await fetch(
    `https://api.sms-activate.org/stubs/handler_api.php?api_key=${apiKey}&action=setStatus&id=${id}&status=1`,
    { signal: AbortSignal.timeout(10_000) }
  ).catch(() => {});

  while (Date.now() - inicio < timeout) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));

    const res = await fetch(
      `https://api.sms-activate.org/stubs/handler_api.php?api_key=${apiKey}&action=getStatus&id=${id}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    const text = await res.text();

    // STATUS_OK:CODE
    if (text.startsWith("STATUS_OK")) {
      const codigo = text.split(":")[1];
      log(`[sms] sms-activate OTP recebido: ${codigo?.slice(0, 2)}***`);
      return codigo;
    }

    if (text === "STATUS_CANCEL") {
      log("[sms] sms-activate cancelado");
      return null;
    }
  }

  log("[sms] sms-activate polling timeout");
  return null;
}
