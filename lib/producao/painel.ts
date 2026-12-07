import type { VpsJob } from "@/lib/vps/types";

/**
 * Contadores do card de progresso da aba Produção (item 14): Rodando,
 * Criadas, Falhas e Caídas — caída = job em erro descartável (container e
 * volume já apagados, botão Recriar). Zerado sem lote ativo.
 */

// Reaproveita a noção de descartada da fila (captcha, @ recusado…).
function ehDescartada(job: Pick<VpsJob, "status" | "error">): boolean {
  return job.status === "error" && !!job.error && /^\[?DESCARTE|CAPTCHA|Confirme que você não é um robô|@ .*recusad/.test(job.error ?? "");
}

export interface ResumoProducao {
  rodando: number;
  criadas: number;
  falhas: number;
  caidas: number;
  total: number;
}

export function resumoProducao(jobs: readonly VpsJob[]): ResumoProducao {
  const contas = jobs.filter((j) => j.kind === "nova-conta");
  return {
    rodando: contas.filter((j) => j.status === "running" || j.status === "queued").length,
    criadas: contas.filter((j) => j.status === "done").length,
    falhas: contas.filter((j) => j.status === "error" && !ehDescartada(j)).length,
    caidas: contas.filter(ehDescartada).length,
    total: contas.length,
  };
}
