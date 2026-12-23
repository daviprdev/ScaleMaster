/**
 * sync.mjs — Loop de sincronização com o SaaS (3 s).
 *
 * Manda capacidade e estado das tarefas, recebe comandos novos.
 * Backoff exponencial em erro (3 → 6 → 12 → 24 → 48 s, teto 60 s).
 * Para de aceitar `cadastrar` quando disco < 20 GB ou memória > 900 MB por worker.
 */
import os from "node:os";
import { execSync } from "node:child_process";

const INTERVALO_MS = 3_000;
const MAX_BACKOFF_MS = 60_000;

export class Sync {
  constructor({ url, token, agenteId, slots, supervisor }) {
    this.url = url.replace(/\/+$/, "");
    this.token = token;
    this.agenteId = agenteId;
    this.slots = slots;
    this.supervisor = supervisor;
    this.backoff = INTERVALO_MS;
    this.rodando = false;
    this.online = false;
    this.ultimoErro = "";
  }

  capacidade() {
    const vcpu = os.cpus().length || 1;
    const totalMb = Math.floor(os.totalmem() / 1024 / 1024);
    const livreMb = Math.floor(os.freemem() / 1024 / 1024);
    let discoLivreGb = 999;
    try {
      const df = execSync("df -BG --output=avail / 2>/dev/null | tail -1", { encoding: "utf8", timeout: 5000 });
      discoLivreGb = parseInt(df) || 999;
    } catch {
      // fora do Linux ou df falhou
    }
    return { livre_mb: livreMb, vcpu, disco_livre_gb: discoLivreGb, ram_total_mb: totalMb };
  }

  async tick() {
    const tarefas = this.supervisor.estadoDasTarefas();
    const cap = this.capacidade();

    const extra = this.supervisor.capacidadeExtra();

    const corpo = {
      agente_id: this.agenteId,
      versao: "0.2.0",
      slots: this.slots,
      capacidade: cap,
      tarefas,
      ...extra,
    };

    try {
      const res = await fetch(`${this.url}/api/contas/agente/sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 401) {
        this.online = false;
        this.logSemRepetir("Token recusado pelo SaaS (401). Verifique SCALEMASTER_AGENT_TOKEN.");
        this.backoff = MAX_BACKOFF_MS;
        return { comandos: [] };
      }

      if (res.status === 503) {
        this.online = false;
        this.logSemRepetir("SaaS indisponível (503).");
        this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
        return { comandos: [] };
      }

      if (!res.ok) {
        this.online = false;
        const body = await res.json().catch(() => ({}));
        this.logSemRepetir(`SaaS respondeu ${res.status}: ${body.error ?? "sem mensagem"}`);
        this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
        return { comandos: [] };
      }

      const data = await res.json();
      this.backoff = INTERVALO_MS;
      if (!this.online) {
        this.online = true;
        this.ultimoErro = "";
        log("Conectado ao SaaS.");
      }

      // DISCO_BAIXO: reporta sem aceitar comandos de cadastrar
      if (cap.disco_livre_gb < 20) {
        log(`DISCO_BAIXO: ${cap.disco_livre_gb} GB livres. Não aceitando cadastrar.`);
        return { comandos: data.comandos?.filter((c) => c.kind !== "cadastrar") ?? [] };
      }

      return { comandos: data.comandos ?? [] };
    } catch (e) {
      this.online = false;
      this.logSemRepetir(`Sem conexão com o SaaS: ${e.message}`);
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
      return { comandos: [] };
    }
  }

  logSemRepetir(msg) {
    if (msg === this.ultimoErro) return;
    this.ultimoErro = msg;
    log(msg);
  }

  async loop() {
    this.rodando = true;
    log(`Sync iniciado → ${this.url} (agente ${this.agenteId}, ${this.slots} slots)`);

    while (this.rodando) {
      const { comandos } = await this.tick();

      for (const cmd of comandos) {
        this.supervisor.despachar(cmd);
      }

      await sleep(this.backoff);
    }
  }

  parar() {
    this.rodando = false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function log(msg) {
  const ts = new Date().toLocaleString("pt-BR");
  console.log(`[${ts}] ${msg}`);
}
