"use client";

import { useState, useEffect } from "react";
import { X, Loader2, AlertCircle, AlertTriangle } from "lucide-react";
import type { AdsAgentProxyInfo, AdsModelo, AdsAppMeta } from "@/lib/ads/types";

interface Props {
  agentId: string;
  proxyInfo?: AdsAgentProxyInfo;
  modelos: AdsModelo[];
  apps: AdsAppMeta[];
  onClose: () => void;
  onCreated: () => void;
}

export function VpsLoteDialog({ agentId, proxyInfo, modelos, apps, onClose, onCreated }: Props) {
  const [quantidade, setQuantidade] = useState(5);
  const [portalLink, setPortalLink] = useState("https://portalapi.shop/mail");
  const [modeloId, setModeloId] = useState("");
  const [appId, setAppId] = useState("");
  const [linkSticker, setLinkSticker] = useState("");
  const [nomeDestaqueCriado, setNomeDestaqueCriado] = useState("AQUI \u{1F517}\u{1F446}");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingPool, setLoadingPool] = useState(true);
  const [modeloPool, setModeloPool] = useState<{ perfil: number; story: number; bio: number; legenda: number } | null>(null);

  const appsAtivos = apps.filter((a) => a.ativo);
  const modelosAtivos = modelos.filter((m) => m.ativo);

  const selectedApp = appsAtivos.find((a) => a.id === appId) ?? null;

  useEffect(() => {
    if (appsAtivos.length > 0 && !appId) {
      setAppId(appsAtivos[0].id);
    }
  }, [appsAtivos, appId]);

  useEffect(() => {
    if (selectedApp) {
      setLinkSticker(selectedApp.linkAdd);
    }
  }, [selectedApp]);

  useEffect(() => {
    if (!modeloId) {
      setModeloPool(null);
      setLoadingPool(false);
      return;
    }
    const m = modelos.find((m) => m.id === modeloId);
    if (m) {
      setModeloPool(m.pool);
      setLoadingPool(false);
    }
  }, [modeloId, modelos]);

  const proxyLivres = proxyInfo?.livres ?? 0;
  const proxyTotal = proxyInfo?.total ?? 0;
  const proxyIntervalo = proxyInfo?.intervaloMin ?? 0;

  const faltam: string[] = [];
  if (modeloPool) {
    if (modeloPool.perfil === 0) faltam.push("fotos de perfil");
    if (modeloPool.story === 0) faltam.push("fotos de story");
  }
  if (proxyTotal > 0 && proxyLivres < quantidade) faltam.push(`${quantidade - proxyLivres} proxies`);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/ads/contas-vps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId,
          quantidade,
          portalLink,
          modeloId: modeloId || undefined,
          appId: appId || undefined,
          linkSaas: selectedApp?.linkAdd ?? "",
          linkSticker: linkSticker || undefined,
          nomeDestaque: nomeDestaqueCriado || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error((json as Record<string, string>).error ?? "Erro");
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar lote");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        className="relative w-full max-w-lg mx-4 rounded-2xl border border-line bg-[var(--surface-raised)] shadow-2xl overflow-hidden"
        style={{ backdropFilter: "blur(28px)" }}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <h2 className="text-lg font-bold text-ink">Novo lote (VPS)</h2>
          <button onClick={onClose} className="p-1 rounded-lg text-ink-3 hover:text-ink hover:bg-surface-hover transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Modelo */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Modelo</label>
            {modelosAtivos.length === 0 ? (
              <p className="text-xs text-ink-3">Nenhum modelo criado. Crie um modelo no pool antes.</p>
            ) : (
              <select
                value={modeloId}
                onChange={(e) => setModeloId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="">Sem modelo (pool global)</option>
                {modelosAtivos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome} ({m.pool.perfil}P · {m.pool.story}S · {m.pool.bio}B · {m.pool.legenda}L)
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Pool do modelo */}
          {modeloPool && !loadingPool && (
            <div className="flex flex-wrap gap-3 text-xs">
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Perfil: <span className="text-ink font-medium">{modeloPool.perfil}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Story: <span className="text-ink font-medium">{modeloPool.story}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Bio: <span className="text-ink font-medium">{modeloPool.bio}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Legenda: <span className="text-ink font-medium">{modeloPool.legenda}</span>
              </span>
              {proxyTotal > 0 && (
                <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                  Proxies: <span className="text-ink font-medium">{proxyLivres}/{proxyTotal}</span>
                </span>
              )}
            </div>
          )}

          {faltam.length > 0 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-xs">
              <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Faltam: {faltam.join(", ")}. Adicione no pool antes de criar o lote.</span>
            </div>
          )}

          {proxyTotal === 0 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--warning-soft,var(--warning)/.1)] text-[var(--warning)] text-xs">
              <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Nenhuma proxy configurada no agente — contas sairão sem proxy.</span>
            </div>
          )}

          {proxyIntervalo > 0 && proxyIntervalo < 15 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--warning-soft,var(--warning)/.1)] text-[var(--warning)] text-xs">
              <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Rotação de {proxyIntervalo} min menor que o ciclo médio (~15 min).</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Quantidade de contas</label>
            <input
              type="number"
              min={1}
              max={50}
              value={quantidade}
              onChange={(e) => setQuantidade(Math.max(1, Math.min(50, parseInt(e.target.value) || 1)))}
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Link Portal OTP</label>
            <input
              type="url"
              value={portalLink}
              onChange={(e) => setPortalLink(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* App Meta */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">App Meta</label>
            {appsAtivos.length === 0 ? (
              <p className="text-xs text-ink-3">Nenhum app cadastrado. Adicione um app primeiro.</p>
            ) : (
              <select
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {appsAtivos.map((a) => (
                  <option key={a.id} value={a.id}>{a.nome}</option>
                ))}
              </select>
            )}
          </div>

          {/* Campos derivados do app — só leitura */}
          {selectedApp && (
            <div className="space-y-2 p-3 rounded-xl bg-surface-hover">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-ink-3 w-24">Link OAuth:</span>
                <span className="text-ink font-mono text-[11px] truncate flex-1">{selectedApp.linkAdd}</span>
              </div>
              {selectedApp.perfilDestaque && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-3 w-24">Perfil destaque:</span>
                  <span className="text-ink">{selectedApp.perfilDestaque}</span>
                </div>
              )}
              {selectedApp.nomeDestaque && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-3 w-24">Destaque perfil:</span>
                  <span className="text-ink">{selectedApp.nomeDestaque}</span>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">URL do sticker de link</label>
            <input
              type="url"
              value={linkSticker}
              onChange={(e) => setLinkSticker(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <p className="text-[11px] text-ink-3 mt-1">Default: link do app selecionado</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Nome do destaque criado na conta</label>
            <input
              type="text"
              value={nomeDestaqueCriado}
              onChange={(e) => setNomeDestaqueCriado(e.target.value)}
              placeholder="AQUI 🔗👆"
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-line flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-line text-sm text-ink-2 hover:bg-surface-hover transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || quantidade <= 0 || !appId || (faltam.length > 0 && !loadingPool)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-primary text-white text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            Criar lote ({quantidade})
          </button>
        </div>
      </div>
    </div>
  );
}
