"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Bot,
  Plus,
  Loader2,
  AlertCircle,
  Users,
  CheckCircle2,
  RefreshCw,
  Copy,
  RotateCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdsResponse, AdsContadores } from "@/lib/ads/types";
import { VpsLoteDialog } from "@/components/dashboard/vps/VpsLoteDialog";
import { ProgressoContasCard } from "@/components/dashboard/vps/ProgressoContasCard";
import { PoolSection } from "@/components/dashboard/vps/PoolSection";
import { AdsPerfilRow } from "@/components/dashboard/ads/AdsPerfilRow";

const EMPTY_CONTADORES: AdsContadores = { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0, caiu: 0, rodando: 0, falhas: 0 };

export default function ContasVpsPage() {
  const [data, setData] = useState<AdsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loteOpen, setLoteOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [cmdCopiado, setCmdCopiado] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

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
    } finally {
      setGenerating(false);
    }
  };

  const copiarComando = useCallback(async () => {
    try {
      await navigator.clipboard.writeText("sudo systemctl start agente-vps-v2\nsudo journalctl -fu agente-vps-v2");
      setCmdCopiado(true);
      setTimeout(() => setCmdCopiado(false), 2000);
    } catch {}
  }, []);

  const contadores = data?.contadores ?? EMPTY_CONTADORES;
  const agents = data?.agents ?? [];
  const lotes = data?.lotes ?? [];
  const modelos = data?.modelos ?? [];
  const apps = data?.apps ?? [];
  const agent = agents[0] ?? null;
  const temLoteAtivo = lotes.some((l) => l.status === "pendente" || l.perfis.some((p) => ["fila", "criando", "conectando", "aguardando_otp", "convite"].includes(p.status)));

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
        <p className="text-sm">Falta aplicar o SQL <code>supabase/ads_contas.sql</code> e <code>supabase/ads_perfis_dados.sql</code> no Supabase.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-ink">Contas VPS — Contextos</h1>
          <p className="text-sm text-ink-3 mt-0.5">Criação automática via Patchright (contextos persistentes)</p>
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
                  {agent ? (agent.hostname ?? "Agente VPS") : "Nenhum agente"}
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
                  {agent.agentVersion ?? "browser-vps"} · {agent.slots ?? 6} slots · {agent.media.story.length} stories · {agent.media.perfil.length} fotos
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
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
        {agent && !agent.online && (
          <div className="mt-3 p-4 rounded-xl bg-surface-hover space-y-2">
            <p className="text-xs text-ink-3 font-medium uppercase tracking-wide">Iniciar agente na VPS</p>
            <div className="space-y-1.5">
              <code className="text-xs text-ink select-all block bg-surface px-3 py-2 rounded-lg font-mono">sudo systemctl start agente-vps-v2</code>
              <div className="flex items-center gap-2">
                <code className="text-xs text-ink select-all flex-1 bg-surface px-3 py-2 rounded-lg font-mono">sudo journalctl -fu agente-vps-v2</code>
                <button
                  onClick={copiarComando}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs text-ink-2 hover:bg-surface transition-colors flex-shrink-0"
                >
                  {cmdCopiado ? <CheckCircle2 size={12} /> : <Copy size={12} />}
                  {cmdCopiado ? "Copiado" : "Copiar tudo"}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-ink-3">Na VPS via SSH. Patchright + Xvfb.</p>
          </div>
        )}
      </div>

      {/* Pool de mídias e textos */}
      <PoolSection />

      {/* Card de progresso */}
      <ProgressoContasCard contadores={contadores} temLoteAtivo={temLoteAtivo} />

      {/* Lotes */}
      {lotes.map((lote) => (
        <div key={lote.id} className="rounded-2xl border border-line bg-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-line flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-ink">
                Lote · {lote.quantidade} contas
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
            {(() => {
              const loteIps = new Set(lote.perfis.map((p) => p.proxyIp).filter(Boolean) as string[]);
              return lote.perfis.map((perfil) => (
              <div key={perfil.id} className="flex items-center">
                <div className="flex-1">
                  <AdsPerfilRow
                    perfil={perfil}
                    loteIps={loteIps}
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
                        const d = await res.json().catch(() => ({}));
                        alert((d as Record<string, string>).error || "Erro ao enviar OTP");
                        return;
                      }
                      fetchData();
                    }}
                    onRemove={async () => {
                      await fetch(`/api/ads/contas/${perfil.id}`, { method: "DELETE" });
                      fetchData();
                    }}
                  />
                </div>
                {(perfil.status === "caiu" || perfil.status === "bloqueada") && (
                  <button
                    onClick={async () => {
                      await fetch(`/api/ads/contas/${perfil.id}/recriar`, { method: "POST" });
                      fetchData();
                    }}
                    className="mr-4 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs text-[var(--warning)] hover:bg-[var(--warning-soft)] transition-colors flex-shrink-0"
                    title="Enfileirar conta nova mantendo histórico"
                  >
                    <RotateCw size={12} />
                    Recriar
                  </button>
                )}
              </div>
            ));
            })()}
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

      {loteOpen && agent && (
        <VpsLoteDialog
          agentId={agent.id}
          proxyInfo={agent.proxyInfo}
          modelos={modelos}
          apps={apps}
          onClose={() => setLoteOpen(false)}
          onCreated={() => { setLoteOpen(false); fetchData(); }}
        />
      )}
    </div>
  );
}
