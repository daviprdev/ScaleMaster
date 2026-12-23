/**
 * supervisor.mjs — Semáforo global, stagger entre disparos, Xvfb por slot,
 * reciclagem de worker a cada 6 contas ou 900 MB, e cleanup de displays.
 *
 * Slots em aguardando_humano NÃO são reciclados nem contados como livres.
 * capacidade reporta em_espera para o SaaS.
 */
import os from "node:os";
import { execSync, spawn } from "node:child_process";
import { log } from "./sync.mjs";

const CONTAS_POR_RECICLAGEM = 6;
const RSS_LIMITE_MB = 900;
const STAGGER_MIN_MS = 240_000;
const STAGGER_MAX_MS = 300_000;
const DISPLAY_BASE = 90;

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function calcularSlots(vcpu = os.cpus().length) {
  return clamp(Math.floor(vcpu / 2), 1, 12);
}

export class Supervisor {
  constructor({ slots, intervaloMs, onComando }) {
    this.slots = slots;
    this.intervaloMs = intervaloMs ?? STAGGER_MIN_MS;
    this.onComando = onComando;
    this.ativas = new Map();
    this.contasPorWorker = new Map();
    this.displays = new Map();
    this.proximoDisparo = 0;
    this.contasTotal = 0;
    this.parado = false;
  }

  estadoDasTarefas() {
    return [...this.ativas.values()].map((t) => ({
      id: t.id,
      status: t.status,
      passo: t.passo ?? null,
      erro: t.erro ?? null,
      ms: t.ms ?? null,
      aguardando: t.aguardando ?? null,
      print_url: t.resultado?.print_url ?? null,
    }));
  }

  contarEmEspera() {
    return [...this.ativas.values()].filter((t) => t.status === "aguardando_humano").length;
  }

  slotsLivres() {
    const rodando = [...this.ativas.values()].filter((t) => t.status === "rodando").length;
    const emEspera = this.contarEmEspera();
    return Math.max(0, this.slots - rodando - emEspera);
  }

  capacidadeExtra() {
    return { em_espera: this.contarEmEspera() };
  }

  despachar(cmd) {
    if (this.parado) return;
    if (this.ativas.has(cmd.id)) return;

    const tarefa = {
      id: cmd.id,
      kind: cmd.kind,
      conta_id: cmd.conta_id,
      payload: cmd.payload,
      status: "rodando",
      passo: null,
      erro: null,
      ms: null,
      aguardando: null,
      resultado: null,
      inicio: Date.now(),
    };
    this.ativas.set(cmd.id, tarefa);

    this.agendarExecucao(tarefa);
  }

  async agendarExecucao(tarefa) {
    const agora = Date.now();
    const falta = this.proximoDisparo - agora;
    if (falta > 0) {
      log(`Stagger: esperando ${Math.round(falta / 1000)}s antes de ${tarefa.kind} ${tarefa.conta_id.slice(0, 8)}`);
      await sleep(falta);
    }
    const intervalo = this.intervaloMs + Math.floor(Math.random() * (STAGGER_MAX_MS - STAGGER_MIN_MS));
    this.proximoDisparo = Date.now() + intervalo;

    const slot = this.proximoSlotDisplay();
    const display = `:${DISPLAY_BASE + slot}`;

    try {
      this.iniciarXvfb(display, slot);
      log(`Slot ${slot} (display ${display}): ${tarefa.kind} conta ${tarefa.conta_id.slice(0, 8)}`);

      await this.onComando(tarefa, { display, slot });

      if (tarefa.status !== "aguardando_humano") {
        tarefa.status = "done";
      }
      tarefa.ms = Date.now() - tarefa.inicio;
    } catch (e) {
      tarefa.status = "falha";
      tarefa.erro = e.message;
      tarefa.ms = Date.now() - tarefa.inicio;
      log(`Falha em ${tarefa.kind} ${tarefa.conta_id.slice(0, 8)}: ${e.message}`);
    } finally {
      if (tarefa.status !== "aguardando_humano") {
        this.pararXvfb(display, slot);
        this.ativas.delete(tarefa.id);
      }
      this.contasTotal += 1;

      if (this.contasTotal % CONTAS_POR_RECICLAGEM === 0) {
        log(`Reciclagem: ${this.contasTotal} contas processadas`);
        this.forcarGc();
      }
    }
  }

  finalizarEspera(tarefaId) {
    const tarefa = this.ativas.get(tarefaId);
    if (tarefa) {
      this.ativas.delete(tarefaId);
    }
  }

  proximoSlotDisplay() {
    for (let i = 0; i < this.slots; i++) {
      if (!this.displays.has(i)) return i;
    }
    return 0;
  }

  iniciarXvfb(display, slot) {
    try {
      execSync("which Xvfb", { stdio: "ignore" });
    } catch {
      throw new Error("XVFB_AUSENTE: Xvfb não encontrado no PATH");
    }
    try {
      const proc = spawn("Xvfb", [display, "-screen", "0", "1366x900x24", "-nolisten", "tcp"], {
        stdio: "ignore",
        detached: true,
      });
      proc.unref();
      this.displays.set(slot, { display, proc });
    } catch (e) {
      log(`Xvfb ${display} falhou: ${e.message}. Seguindo com DISPLAY existente.`);
    }
  }

  pararXvfb(display, slot) {
    const info = this.displays.get(slot);
    if (info?.proc) {
      try {
        info.proc.kill("SIGTERM");
      } catch {
        // já morreu
      }
    }
    this.displays.delete(slot);
  }

  limparDisplays() {
    for (const [slot, info] of this.displays) {
      try {
        info.proc?.kill("SIGTERM");
      } catch {
        // já morreu
      }
    }
    this.displays.clear();
  }

  forcarGc() {
    if (global.gc) {
      try { global.gc(); } catch { /* sem --expose-gc */ }
    }
  }

  verificarMemoria() {
    try {
      const rss = process.memoryUsage.rss() / 1024 / 1024;
      if (rss > RSS_LIMITE_MB) {
        log(`MEMORIA_ALTA: RSS ${Math.round(rss)} MB > ${RSS_LIMITE_MB} MB. Rejeitando novos cadastrar.`);
        return true;
      }
    } catch {
      // memoryUsage pode falhar
    }
    return false;
  }

  parar() {
    this.parado = true;
    this.limparDisplays();
    log("Supervisor parado. Displays limpos.");
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
