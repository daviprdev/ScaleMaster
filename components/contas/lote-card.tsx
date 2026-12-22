"use client";

import { cn } from "@/lib/utils";
import { type LoteResumo, contarStatus } from "@/lib/contas/lote";
import { Loader2, CheckCircle, XCircle, Clock, Zap } from "lucide-react";

interface LoteCardProps {
  lote: LoteResumo;
  onRefazer?: (contaId: string) => void;
}

const STATUS_COR: Record<string, string> = {
  rodando: "text-blue-400",
  criadas: "text-yellow-400",
  conectadas: "text-emerald-400",
  falhas: "text-red-400",
  pendentes: "text-ink-2",
};

export function LoteCard({ lote, onRefazer }: LoteCardProps) {
  const counts = contarStatus(lote.contas);
  const progresso = lote.contas.length > 0
    ? Math.round(((counts.conectadas + counts.falhas) / counts.total) * 100)
    : 0;

  return (
    <div className="glass-card p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-brand" />
          <span className="text-sm font-medium text-ink">
            Lote #{lote.id.slice(0, 8)}
          </span>
          <span className="text-xs text-ink-2">
            {new Date(lote.criado_em).toLocaleDateString("pt-BR")}
          </span>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full bg-ink/10 text-ink-2">
          {lote.modo}
        </span>
      </div>

      {/* barra de progresso */}
      <div className="w-full h-1.5 rounded-full bg-ink/10 mb-3 overflow-hidden">
        <div
          className="h-full rounded-full bg-brand transition-all duration-500"
          style={{ width: `${progresso}%` }}
        />
      </div>

      {/* contadores */}
      <div className="grid grid-cols-5 gap-2 mb-3">
        {(["rodando", "criadas", "conectadas", "falhas", "pendentes"] as const).map((key) => (
          <div key={key} className="text-center">
            <div className={cn("text-lg font-semibold", STATUS_COR[key])}>
              {counts[key]}
            </div>
            <div className="text-[10px] text-ink-2 capitalize">{key}</div>
          </div>
        ))}
      </div>

      {/* lista de contas */}
      <div className="space-y-1">
        {lote.contas.map((conta) => (
          <div
            key={conta.id}
            className="flex items-center justify-between py-1 px-2 rounded text-xs hover:bg-ink/5"
          >
            <div className="flex items-center gap-2">
              <StatusIcon status={conta.status} />
              <span className="text-ink font-mono">
                {conta.usuario ?? conta.id.slice(0, 8)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {conta.erro && (
                <span className="text-red-400 text-[10px]">{conta.erro}</span>
              )}
              {conta.status === "falha" && onRefazer && (
                <button
                  onClick={() => onRefazer(conta.id)}
                  className="text-brand hover:text-brand/80 text-[10px] font-medium"
                >
                  Refazer
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "cadastrando":
    case "perfil":
    case "conectando":
    case "aquecendo":
      return <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />;
    case "conectada":
    case "pronta":
      return <CheckCircle className="w-3 h-3 text-emerald-400" />;
    case "falha":
      return <XCircle className="w-3 h-3 text-red-400" />;
    default:
      return <Clock className="w-3 h-3 text-ink-2" />;
  }
}
