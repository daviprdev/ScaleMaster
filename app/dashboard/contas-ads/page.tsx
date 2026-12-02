"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Bot,
  Plus,
  Loader2,
  AlertCircle,
  Users,
  UserPlus,
  CheckCircle2,
  XCircle,
  Link2,
  RefreshCw,
  Play,
  Terminal,
  Copy,
  FileText,
  Clock,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdsResponse, AdsAgent, AdsLote, AdsPerfil, AdsContadores } from "@/lib/ads/types";
import { MOTIVOS_ALERTA } from "@/lib/ads/types";
import { LoteDialog } from "@/components/dashboard/ads/LoteDialog";
import { AdsLogPanel } from "@/components/dashboard/ads/AdsLogPanel";
import { AdsPerfilRow } from "@/components/dashboard/ads/AdsPerfilRow";

const EMPTY_CONTADORES: AdsContadores = { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0 };

export default function ContasAdsPage() {
  const [data, setData] = useState<AdsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loteOpen, setLoteOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [mostrarAlternativas, setMostrarAlternativas] = useState(false);
  const [cmdCopiado, setCmdCopiado] = useState(false);
  const [aguardandoAgente, setAguardandoAgente] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [mostrarChecklist, setMostrarChecklist] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch("/api/ads");
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error((j as Record<string, string>).error ?? `HTTP ${res.status}`);
      }
      const json = (await res.json()) as AdsResponse;
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const startPolling = () => {
      intervalRef.current = setInterval(fetchData, 3000);
    };
    const stopPolling = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
    const onVisChange = () => {
      if (document.hidden) stopPolling();
      else { fetchData(); startPolling(); }
    };
    startPolling();
    document.addEventListener("visibilitychange", onVisChange);
    return () => { stopPolling(); document.removeEventListener("visibilitychange", onVisChange); };
  }, [fetchData]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/ads/agentes", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error((json as Record<string, string>).error ?? "Erro");
      const token = (json as { token: string }).token;
      setCopiedToken(token);
      try { await navigator.clipboard.writeText(token); } catch {}
      fetchData();
    } catch {
      // silêncio
    } finally {
      setGenerating(false);
    }
  };

  const iniciarAgente = useCallback(() => {
    setAguardandoAgente(true);
    setMostrarChecklist(false);
    setCountdown(30);
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          if (countdownRef.current) clearInterval(countdownRef.current);
          setAguardandoAgente(false);
          setMostrarChecklist(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  useEffect(() => {
    return () => { if (countdownRef.current) clearInterval(countdownRef.current); };
  }, []);

  const copiarComando = useCallback(async () => {
    try {
      await navigator.clipboard.writeText("cd agente-adspower; node supervisor.mjs");
      setCmdCopiado(true);
      setTimeout(() => setCmdCopiado(false), 2000);
    } catch {
      setMostrarAlternativas(true);
    }
  }, []);

  const contadores = data?.contadores ?? EMPTY_CONTADORES;
  const agents = data?.agents ?? [];
  const lotes = data?.lotes ?? [];
  const agent = agents[0] ?? null;

  useEffect(() => {
    if (aguardandoAgente && agent?.online) {
      setAguardandoAgente(false);
      setMostrarChecklist(false);
      setCountdown(0);
      if (countdownRef.current) clearInterval(countdownRef.current);
    }
  }, [aguardandoAgente, agent?.online]);

  const statCards = [
    { label: "Total", value: contadores.total, icon: Users, color: "text-primary-2" },
    { label: "Criadas", value: contadores.criadas, icon: CheckCircle2, color: "text-[var(--success)]" },
    { label: "Convites", value: contadores.convites, icon: UserPlus, color: "text-[var(--warning)]" },
    { label: "Conectadas", value: contadores.conectadas, icon: Link2, color: "text-[var(--success)]" },
    { label: "Caídas", value: contadores.caidas, icon: XCircle, color: "text-[var(--danger)]" },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="animate-spin text-ink-3" size={28} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-ink-3">
        <AlertCircle size={28} />
        <p className="text-sm">{error}</p>
        <button onClick={fetchData} className="text-primary text-sm hover:underline">Tentar de novo</button>
      </div>
    );
  }

  if (data && !data.available) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-ink-3">
        <AlertCircle size={28} />
        <p className="text-sm">Falta aplicar o SQL <code>supabase/ads_contas.sql</code> no Supabase.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-ink">Contas AdsPower</h1>
          <p className="text-sm text-ink-3 mt-0.5">Criação e gerenciamento de contas pelo AdsPower</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchData}
            className="p-2.5 rounded-xl border border-line hover:bg-surface-hover text-ink-3 hover:text-ink transition-colors"
          >
            <RefreshCw size={16} />
          </button>
          {agent && (
            <button
              onClick={() => setLoteOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-primary text-white text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <Plus size={16} />
              Novo lote
            </button>
          )}
        </div>
      </div>

      {/* Agent card */}
      <div className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={cn(
              "w-10 h-10 rounded-xl flex items-center justify-center",
              agent?.online ? "bg-[var(--success-soft)]" : "bg-surface-hover"
            )}>
              <Bot size={20} className={agent?.online ? "text-[var(--success)]" : "text-ink-3"} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-ink">
                  {agent ? (agent.hostname ?? "Agente AdsPower") : "Nenhum agente"}
                </span>
                {agent && (
                  <span className={cn(
                    "text-[11px] px-2 py-0.5 rounded-full font-medium",
                    agent.online
                      ? "bg-[var(--success-soft)] text-[var(--success)]"
                      : "bg-surface-hover text-ink-3"
                  )}>
                    {agent.online ? "Online" : "Offline"}
                  </span>
                )}
              </div>
              {agent && (
                <p className="text-xs text-ink-3 mt-0.5">
                  v{agent.agentVersion ?? "?"} · {agent.slots ?? 22} slots · {agent.media.story.length} stories · {agent.media.perfil.length} fotos
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {agent && (
              <a
                href="scalemaster-adspower://start"
                onClick={() => { if (!agent.online) iniciarAgente(); }}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all cursor-pointer",
                  agent.online
                    ? "border border-line text-ink-2 hover:bg-surface-hover"
                    : "bg-gradient-primary text-white hover:opacity-90"
                )}
              >
                {aguardandoAgente ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Aguardando ({countdown}s)
                  </>
                ) : (
                  <>
                    <Play size={14} /> Iniciar agente
                  </>
                )}
              </a>
            )}
            {agent && (
              <button
                onClick={() => setMostrarAlternativas((v) => !v)}
                className="p-2 rounded-xl border border-line text-ink-3 hover:bg-surface-hover transition-colors"
                title="Alternativas para iniciar"
              >
                <Terminal size={14} />
              </button>
            )}
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="px-3 py-2 rounded-xl border border-line text-sm text-ink-2 hover:bg-surface-hover transition-colors disabled:opacity-50"
            >
              {generating ? <Loader2 size={14} className="animate-spin" /> : "Gerar código"}
            </button>
          </div>
        </div>
        {copiedToken && (
          <div className="mt-3 flex items-center gap-2 p-3 rounded-xl bg-[var(--success-soft)] text-[var(--success)]">
            <CheckCircle2 size={14} />
            <code className="text-xs flex-1 truncate">{copiedToken}</code>
            <span className="text-xs">Copiado</span>
          </div>
        )}
        {/* Alternativas de inicialização */}
        {mostrarAlternativas && agent && (
          <div className="mt-3 p-4 rounded-xl bg-surface-hover space-y-3">
            <p className="text-xs text-ink-3 font-medium uppercase tracking-wide">Alternativas para iniciar</p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={copiarComando}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs text-ink-2 hover:bg-surface transition-colors"
              >
                {cmdCopiado ? <CheckCircle2 size={12} /> : <Copy size={12} />}
                {cmdCopiado ? "Copiado" : "Copiar comando"}
              </button>
              <a
                href="scalemaster-adspower://start"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs text-ink-2 hover:bg-surface transition-colors"
              >
                <ExternalLink size={12} /> Abrir pelo link
              </a>
            </div>
            <div className="mt-2">
              <p className="text-xs text-ink-3 mb-1">Comando manual (PowerShell):</p>
              <code className="text-xs text-ink select-all block bg-surface p-2 rounded-lg">cd agente-adspower; node supervisor.mjs</code>
            </div>
          </div>
        )}
        {/* Checklist de diagnóstico após timeout */}
        {mostrarChecklist && agent && (
          <div className="mt-3 p-4 rounded-xl border border-[var(--warning)] bg-[var(--warning-soft)] space-y-2">
            <div className="flex items-center gap-2 text-[var(--warning)]">
              <AlertCircle size={14} />
              <span className="text-xs font-semibold">Agente não conectou em 30s</span>
            </div>
            <ul className="text-xs text-ink-2 space-y-1.5 ml-5 list-disc">
              <li>O Chrome pode ter bloqueado o protocolo. Vá em <code className="text-[10px]">chrome://settings/content/handlers</code> e remova <code className="text-[10px]">scalemaster-adspower</code> da lista.</li>
              <li>Use o <strong>.cmd da Área de Trabalho</strong>: &quot;Iniciar Agente AdsPower.cmd&quot;</li>
              <li>Ou cole no terminal: <code className="text-[10px]">cd agente-adspower; node supervisor.mjs</code></li>
              <li>Confira o log em <code className="text-[10px]">agente-adspower/agente-inicio.log</code></li>
            </ul>
          </div>
        )}
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {statCards.map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2 mb-2">
              <s.icon size={16} className={s.color} />
              <span className="text-xs text-ink-3 uppercase tracking-wide">{s.label}</span>
            </div>
            <p className="text-2xl font-bold text-ink">{s.value}</p>
          </div>
        ))}
      </div>

      {/* Lotes */}
      {lotes.map((lote) => (
        <div key={lote.id} className="rounded-2xl border border-line bg-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-line flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-ink">
                Lote · {lote.quantidade} perfis
              </span>
              <span className="text-xs text-ink-3 ml-3">
                {new Date(lote.criadoEm).toLocaleString("pt-BR")}
              </span>
            </div>
            <span className={cn(
              "text-xs px-2 py-0.5 rounded-full font-medium",
              lote.status === "pendente" ? "bg-[var(--warning-soft)] text-[var(--warning)]" :
              lote.status === "concluido" ? "bg-[var(--success-soft)] text-[var(--success)]" :
              "bg-surface-hover text-ink-3"
            )}>
              {lote.status}
            </span>
          </div>
          <div className="divide-y divide-line">
            {lote.perfis.map((perfil) => (
              <AdsPerfilRow
                key={perfil.id}
                perfil={perfil}
                onContinue={async () => {
                  await fetch(`/api/ads/contas/${perfil.id}/continuar`, { method: "POST" });
                  fetchData();
                }}
                onSubmitOtp={async (otp: string) => {
                  const res = await fetch(`/api/ads/contas/${perfil.id}/continuar`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ otp }),
                  });
                  if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    alert(data.error || "Erro ao enviar OTP");
                    return;
                  }
                  fetchData();
                }}
                onRemove={async () => {
                  await fetch(`/api/ads/contas/${perfil.id}`, { method: "DELETE" });
                  fetchData();
                }}
              />
            ))}
            {lote.perfis.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-ink-3">Nenhum perfil no lote</div>
            )}
          </div>
        </div>
      ))}

      {lotes.length === 0 && agent && (
        <div className="rounded-2xl border border-line bg-surface py-16 text-center text-ink-3">
          <Users size={32} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm">Nenhum lote criado</p>
          <button
            onClick={() => setLoteOpen(true)}
            className="mt-3 text-sm text-primary hover:underline"
          >
            Criar primeiro lote
          </button>
        </div>
      )}

      {/* Log ao vivo */}
      <AdsLogPanel />

      {/* Dialog */}
      {loteOpen && agent && (
        <LoteDialog
          agentId={agent.id}
          mediaStory={agent.media.story.length}
          mediaPerfil={agent.media.perfil.length}
          availableProfiles={agent.adsProfiles ?? []}
          usedProfileIds={lotes.flatMap((l) => l.perfis.map((p) => p.adsProfileId).filter((id): id is string => !!id))}
          onClose={() => setLoteOpen(false)}
          onCreated={() => { setLoteOpen(false); fetchData(); }}
        />
      )}
    </div>
  );
}
