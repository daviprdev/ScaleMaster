"use client";

/** Cliente da aba Produção: leitura dos modelos/apps e, se existir, das contas (para o card de progresso). */

import type { Modelo, AppMeta } from "./types";
import type { VpsJob } from "@/lib/vps/types";

export interface ProducaoData {
  available: boolean;
  modelos: Modelo[];
  apps: AppMeta[];
  /** Contas da aba Contas VPS (card de progresso); vazio se a leitura falhar. */
  jobs: VpsJob[];
}

async function lerJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as T | null;
}

export async function loadProducao(): Promise<ProducaoData> {
  const base = await lerJson<{ available: boolean; modelos: Modelo[]; apps: AppMeta[]; error?: string }>("/api/producao");
  if (!base) throw new Error("Não foi possível ler os modelos. Tente de novo.");
  if (!base.available) return { available: false, modelos: [], apps: [], jobs: [] };
  // Contas vêm do mesmo /api/vps da aba Contas VPS; falha não derruba a aba.
  const vps = await lerJson<{ jobs?: VpsJob[] }>("/api/vps");
  return { available: true, modelos: base.modelos, apps: base.apps, jobs: vps?.jobs ?? [] };
}
