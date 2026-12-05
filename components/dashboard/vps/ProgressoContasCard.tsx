"use client";

import { Loader2, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";
import type { AdsContadores } from "@/lib/ads/types";

interface Props {
  contadores: AdsContadores;
  temLoteAtivo: boolean;
}

const blocos = [
  { key: "rodando" as const, label: "Rodando", icon: Loader2, color: "text-primary", bg: "bg-[var(--info-soft)]", animate: true },
  { key: "criadas" as const, label: "Criadas", icon: CheckCircle2, color: "text-[var(--success)]", bg: "bg-[var(--success-soft)]", animate: false },
  { key: "falhas" as const, label: "Falhas", icon: XCircle, color: "text-[var(--danger)]", bg: "bg-[var(--danger-soft)]", animate: false },
  { key: "caiu" as const, label: "Caídas", icon: AlertTriangle, color: "text-[var(--warning)]", bg: "bg-[var(--warning-soft)]", animate: false },
] as const;

export function ProgressoContasCard({ contadores, temLoteAtivo }: Props) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {blocos.map((b) => {
        const valor = temLoteAtivo ? contadores[b.key] : 0;
        const total = contadores[b.key];
        return (
          <div key={b.key} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2 mb-2">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${b.bg}`}>
                <b.icon size={16} className={`${b.color} ${b.animate && valor > 0 ? "animate-spin" : ""}`} />
              </div>
              <span className="text-xs text-ink-3 uppercase tracking-wide font-medium">{b.label}</span>
            </div>
            <p className="text-3xl font-bold text-ink">{valor}</p>
            <p className="text-xs text-ink-3 mt-0.5 opacity-60">total: {total}</p>
          </div>
        );
      })}
    </div>
  );
}
