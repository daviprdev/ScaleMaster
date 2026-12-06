"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { MOTIVOS_ALERTA, type AdsPerfil } from "@/lib/ads/types";
import {
  Loader2,
  AlertTriangle,
  Play,
  Trash2,
  User,
  KeyRound,
  Send,
  Shield,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";

interface Props {
  perfil: AdsPerfil;
  loteIps: Set<string>;
  onContinue: () => void;
  onSubmitOtp?: (otp: string) => Promise<void>;
  onRemove: () => void;
}

function statusLabel(s: string): string {
  switch (s) {
    case "fila": return "Na fila";
    case "criando": return "Criando";
    case "convite": return "Convite pendente";
    case "aguardando_otp": return "Aguardando OTP";
    case "conectando": return "Conectando";
    case "conectada": return "Conectada";
    case "caida": return "Caída";
    case "removida": return "Removida";
    default: return s;
  }
}

function statusColor(s: string): string {
  switch (s) {
    case "fila": return "text-ink-3";
    case "criando": return "text-primary-2";
    case "convite": return "text-[var(--warning)]";
    case "aguardando_otp": return "text-[var(--warning)]";
    case "conectando": return "text-primary";
    case "conectada": return "text-[var(--success)]";
    case "caida": return "text-[var(--danger)]";
    case "removida": return "text-ink-3";
    default: return "text-ink-3";
  }
}

function StepBar({ steps }: { steps: unknown[] }) {
  if (!steps.length) return null;
  const done = steps.filter((s: unknown) => {
    if (typeof s !== "object" || !s) return false;
    return (s as Record<string, unknown>).status === "done";
  }).length;
  const pct = Math.round((done / steps.length) * 100);
  return (
    <div className="flex items-center gap-2 min-w-[80px]">
      <div className="flex-1 h-1.5 rounded-full bg-surface-hover overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-primary transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-[11px] text-ink-3 tabular-nums">{done}/{steps.length}</span>
    </div>
  );
}

function proxyShield(ip: string | null, proxyLine: string | null, loteIps: Set<string>) {
  if (!ip && !proxyLine) return { icon: Shield, color: "text-ink-3", title: "Sem proxy" };
  if (!ip && proxyLine) return { icon: Shield, color: "text-ink-3", title: `Proxy: ${proxyLine.slice(0, 40)} (IP pendente)` };
  const count = [...loteIps].filter((v) => v === ip).length;
  if (count <= 1) return { icon: ShieldCheck, color: "text-[var(--success)]", title: `IP único: ${ip}${proxyLine ? ` · ${proxyLine.slice(0, 30)}` : ""}` };
  return { icon: ShieldAlert, color: "text-[var(--danger)]", title: `IP repetido: ${ip} (${count}×)${proxyLine ? ` · ${proxyLine.slice(0, 30)}` : ""}` };
}

export function AdsPerfilRow({ perfil, loteIps, onContinue, onSubmitOtp, onRemove }: Props) {
  const [otpValue, setOtpValue] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const isAlert = perfil.motivo && MOTIVOS_ALERTA.includes(perfil.motivo);
  const shield = proxyShield(perfil.proxyIp, perfil.proxyLine, loteIps);

  return (
    <div className={cn(
      "flex items-center gap-4 px-5 py-3 text-sm",
      isAlert && "bg-[var(--danger-soft)]"
    )}>
      {/* Avatar/icon */}
      <div className="w-8 h-8 rounded-full bg-surface-hover flex items-center justify-center flex-shrink-0 overflow-hidden">
        {perfil.midiaPerfilUrl ? (
          <img src={perfil.midiaPerfilUrl} alt="" className="w-full h-full object-cover" />
        ) : (
          <User size={14} className="text-ink-3" />
        )}
      </div>

      {/* Proxy shield */}
      <div className={cn("flex-shrink-0", shield.color)} title={shield.title}>
        <shield.icon size={14} />
      </div>

      {/* Perfil ID */}
      <div className="w-24 truncate text-ink-3 text-xs">
        {perfil.perfilId ?? "—"}
      </div>

      {/* Username */}
      <div className="w-32 truncate font-medium text-ink">
        {perfil.username ? `@${perfil.username}` : "—"}
      </div>

      {/* Steps */}
      <div className="flex-1 min-w-0">
        <StepBar steps={perfil.steps} />
      </div>

      {/* Status */}
      <div className={cn("w-28 text-xs font-medium", statusColor(perfil.status))}>
        {perfil.status === "criando" && <Loader2 size={12} className="inline animate-spin mr-1" />}
        {statusLabel(perfil.status)}
      </div>

      {/* Motivo */}
      <div className={cn("w-40 text-xs truncate", isAlert ? "text-[var(--danger)] font-medium" : "text-ink-3")}>
        {isAlert && <AlertTriangle size={12} className="inline mr-1" />}
        {perfil.motivo ?? "—"}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 flex-shrink-0">
        {perfil.status === "convite" && (
          <button
            onClick={onContinue}
            className="px-2.5 py-1.5 rounded-lg bg-[var(--success-soft)] text-[var(--success)] text-xs font-medium hover:opacity-80 transition-opacity"
          >
            <Play size={12} className="inline mr-1" />
            Continuar
          </button>
        )}
        {perfil.status === "aguardando_otp" && onSubmitOtp && (
          <form
            className="flex items-center gap-1"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!otpValue.trim() || otpSending) return;
              setOtpSending(true);
              try {
                await onSubmitOtp(otpValue.trim());
                setOtpValue("");
              } finally {
                setOtpSending(false);
              }
            }}
          >
            <KeyRound size={14} className="text-[var(--warning)] flex-shrink-0" />
            <input
              type="text"
              value={otpValue}
              onChange={(e) => setOtpValue(e.target.value)}
              placeholder="Código OTP"
              className="w-24 px-2 py-1 rounded-lg bg-surface-hover border border-border text-xs text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
              disabled={otpSending}
              autoFocus
            />
            <button
              type="submit"
              disabled={!otpValue.trim() || otpSending}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--warning-soft,var(--warning)/.1)] text-[var(--warning)] text-xs font-medium hover:opacity-80 transition-opacity disabled:opacity-40"
            >
              {otpSending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            </button>
          </form>
        )}
        <button
          onClick={onRemove}
          className="p-1.5 rounded-lg text-ink-3 hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] transition-colors"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
