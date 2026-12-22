/**
 * email.mjs — OTP por e-mail via IMAP (catch-all).
 *
 * Polling a cada 5s, timeout 180s.
 * Extrai o código de 6 dígitos do corpo do e-mail do Instagram.
 * Requer IMAP_HOST, IMAP_PORT, IMAP_USER, IMAP_PASS no .env.local.
 */
import { log } from "../sync.mjs";
import { createConnection } from "node:net";
import { connect as tlsConnect } from "node:tls";

const POLL_INTERVAL = 5_000;
const DEFAULT_TIMEOUT = 180_000;
const CODE_RE = /\b(\d{6})\b/;

export async function obterOtpEmail({ email, timeout = DEFAULT_TIMEOUT }) {
  const host = process.env.IMAP_HOST;
  const port = Number(process.env.IMAP_PORT) || 993;
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;

  if (!host || !user || !pass) {
    log("[email] IMAP não configurado (IMAP_HOST/IMAP_USER/IMAP_PASS)");
    return null;
  }

  const inicio = Date.now();

  while (Date.now() - inicio < timeout) {
    try {
      const codigo = await buscarCodigoImap({ host, port, user, pass, email });
      if (codigo) {
        log(`[email] OTP encontrado: ${codigo.slice(0, 2)}***`);
        return codigo;
      }
    } catch (e) {
      log(`[email] erro IMAP: ${e.message}`);
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
  }

  log("[email] timeout esperando OTP");
  return null;
}

async function buscarCodigoImap({ host, port, user, pass, email }) {
  return new Promise((resolve, reject) => {
    let respostas = "";
    let estado = "greeting";
    let msgBody = "";
    let timer;

    const limpar = () => {
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
    };

    timer = setTimeout(() => {
      limpar();
      reject(new Error("IMAP_TIMEOUT"));
    }, 30_000);

    const socket = port === 993
      ? tlsConnect({ host, port, rejectUnauthorized: false }, () => {})
      : createConnection({ host, port });

    socket.setEncoding("utf8");

    const enviar = (cmd) => {
      socket.write(cmd + "\r\n");
    };

    socket.on("data", (chunk) => {
      respostas += chunk;

      if (estado === "greeting" && respostas.includes("OK")) {
        estado = "login";
        enviar(`A1 LOGIN "${user}" "${pass}"`);
        return;
      }

      if (estado === "login" && respostas.includes("A1 OK")) {
        estado = "select";
        enviar("A2 SELECT INBOX");
        return;
      }

      if (estado === "select" && respostas.includes("A2 OK")) {
        estado = "search";
        // buscar e-mails do IG para o endereço destino nos últimos 5 min
        enviar(`A3 SEARCH UNSEEN FROM "instagram" TO "${email}"`);
        return;
      }

      if (estado === "search" && respostas.includes("A3 OK")) {
        const searchLine = respostas.split("\r\n").find((l) => l.startsWith("* SEARCH"));
        if (!searchLine || searchLine.trim() === "* SEARCH") {
          limpar();
          resolve(null);
          return;
        }
        const nums = searchLine.replace("* SEARCH", "").trim().split(/\s+/);
        const ultimo = nums[nums.length - 1];
        estado = "fetch";
        enviar(`A4 FETCH ${ultimo} BODY[TEXT]`);
        return;
      }

      if (estado === "fetch") {
        msgBody += chunk;
        if (msgBody.includes("A4 OK") || msgBody.includes("A4 NO")) {
          const match = CODE_RE.exec(msgBody);
          limpar();
          resolve(match ? match[1] : null);
          return;
        }
      }
    });

    socket.on("error", (e) => {
      limpar();
      reject(e);
    });

    socket.on("close", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}
