"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { type LoteResumo, contarStatus } from "@/lib/contas/lote";
import { Loader2, CheckCircle, XCircle, Clock, Zap, MessageSquare, Eye } from "lucide-react";

interface LoteCardProps {
  lote: LoteResumo;
  onRefazer?: (contaId: string) => void;
  onResponder?: (comandoId: string, resposta: string) => void;
}

const STATUS_COR: Record<string, string> = {
  rodando: "text-blue-400",
  criadas: "text-yellow-400",
  conectadas: "text-emerald-400",
  prontas: "text-emerald-400",
  falhas: "text-red-400",
  pendentes: "text-ink-2",
  aguardando: "text-orange-400",
};

const STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  cadastrando: "Cadastrando",
  cadastrada: "Cadastrada",
  perfil: "Perfil",
  convidando: "Convidando",
  aguardando_aceite: "Aguardando aceite",
  aceitando: "Aceitando",
  oauth: "OAuth",
  conectada: "Conectada",
  aquecendo: "Aquecendo",
  pronta: "Pronta",
  falha: "Falha",
};

export function LoteCard({ lote, onRefazer, onResponder }: LoteCardProps) {
  const counts = contarStatus(lote.contas);
  const total = lote.contas.length || 1;
  const prontas = lote.contas.filter((c) => c.status === "pronta" || c.status === "conectada").length;
  const falhas = lote.contas.filter((c) => c.status === "falha").length;
  const progresso = Math.round(((prontas + falhas) / total) * 100);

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
          {lote.status}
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
          <ContaRow
            key={conta.id}
            conta={conta}
            onRefazer={onRefazer}
            onResponder={onResponder}
          />
        ))}
      </div>
    </div>
  );
}

function ContaRow({
  conta,
  onRefazer,
  onResponder,
}: {
  conta: any;
  onRefazer?: (contaId: string) => void;
  onResponder?: (comandoId: string, resposta: string) => void;
}) {
  const [modalAberto, setModalAberto] = useState(false);

  return (
    <>
      <div className="flex items-center justify-between py-1 px-2 rounded text-xs hover:bg-ink/5">
        <div className="flex items-center gap-2 min-w-0">
          <StatusIcon status={conta.status} />
          <span className="text-ink font-mono truncate">
            {conta.usuario ?? conta.id.slice(0, 8)}
          </span>
          <span className="text-ink-2 text-[10px]">
            {STATUS_LABEL[conta.status] ?? conta.status}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {conta.erro && (
            <span className="text-red-400 text-[10px] truncate max-w-[120px]">{conta.erro}</span>
          )}
          {conta.status === "falha" && onRefazer && (
            <button
              onClick={() => onRefazer(conta.id)}
              className="text-brand hover:text-brand/80 text-[10px] font-medium"
            >
              Refazer
            </button>
          )}
          {conta.aguardando_humano && (
            <button
              onClick={() => setModalAberto(true)}
              className="flex items-center gap-1 text-orange-400 hover:text-orange-300 text-[10px] font-medium"
            >
              <MessageSquare className="w-3 h-3" />
              Responder
            </button>
          )}
        </div>
      </div>

      {modalAberto && conta.aguardando_humano && (
        <HumanoModal
          conta={conta}
          onClose={() => setModalAberto(false)}
          onResponder={onResponder}
        />
      )}
    </>
  );
}

const AGUARDANDO_LABEL: Record<string, string> = {
  portal_codigo: "Código do Portal",
  gmail: "Endereço Gmail",
  codigo_confirmacao: "Código de Confirmação",
  captcha: "Captcha",
  convidador_login: "Login do Convidador",
  facebook_login: "Login do Facebook",
};

function HumanoModal({
  conta,
  onClose,
  onResponder,
}: {
  conta: any;
  onClose: () => void;
  onResponder?: (comandoId: string, resposta: string) => void;
}) {
  const [valor, setValor] = useState("");
  const [enviando, setEnviando] = useState(false);

  const tipo = conta.aguardando_humano?.tipo ?? "?";
  const label = AGUARDANDO_LABEL[tipo] ?? tipo;

  const handleEnviar = async () => {
    if (!valor.trim() || !conta.aguardando_humano?.comando_id) return;
    setEnviando(true);
    try {
      onResponder?.(conta.aguardando_humano.comando_id, valor.trim());
      onClose();
    } catch {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="glass-card p-6 max-w-md w-full mx-4 space-y-4">
        <h3 className="text-sm font-semibold text-ink">
          Aguardando Resposta — {conta.usuario ?? conta.id.slice(0, 8)}
        </h3>

        <div className="text-xs text-ink-2">
          Tipo: <span className="text-orange-400 font-medium">{label}</span>
        </div>

        {conta.aguardando_humano?.print_url && (
          <div className="border border-ink/10 rounded overflow-hidden">
            <img
              src={conta.aguardando_humano.print_url}
              alt="Print da tela"
              className="w-full"
            />
          </div>
        )}

        <div>
          <label className="text-xs text-ink-2 block mb-1">Resposta</label>
          <input
            type="text"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            placeholder="Digite a resposta..."
            className="w-full bg-ink/5 border border-ink/10 rounded px-3 py-2 text-sm text-ink"
            autoFocus
            onKeyDown={(e) => e.key === "Enter" && handleEnviar()}
          />
        </div>

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs text-ink-2 hover:text-ink rounded"
          >
            Cancelar
          </button>
          <button
            onClick={handleEnviar}
            disabled={!valor.trim() || enviando}
            className="px-4 py-2 text-xs bg-brand text-white rounded font-medium disabled:opacity-50"
          >
            {enviando ? "Enviando..." : "Enviar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "cadastrando":
    case "perfil":
    case "convidando":
    case "aceitando":
    case "oauth":
    case "aquecendo":
      return <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />;
    case "aguardando_aceite":
      return <Clock className="w-3 h-3 text-orange-400" />;
    case "conectada":
    case "pronta":
      return <CheckCircle className="w-3 h-3 text-emerald-400" />;
    case "falha":
      return <XCircle className="w-3 h-3 text-red-400" />;
    case "cadastrada":
      return <CheckCircle className="w-3 h-3 text-yellow-400" />;
    default:
      return <Clock className="w-3 h-3 text-ink-2" />;
  }
}
