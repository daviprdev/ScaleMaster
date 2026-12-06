"use client";

import { useState, useEffect } from "react";
import { X, Loader2, AlertCircle, AlertTriangle } from "lucide-react";
import type { AdsPoolContagem, AdsAgentProxyInfo } from "@/lib/ads/types";

interface Props {
  agentId: string;
  proxyInfo?: AdsAgentProxyInfo;
  onClose: () => void;
  onCreated: () => void;
}

const EMPTY: AdsPoolContagem = {
  perfil: { livre: 0, usada: 0 },
  story: { livre: 0, usada: 0 },
  bio: { livre: 0, usada: 0 },
  legenda: { livre: 0, usada: 0 },
};

export function VpsLoteDialog({ agentId, proxyInfo, onClose, onCreated }: Props) {
  const [quantidade, setQuantidade] = useState(5);
  const [portalLink, setPortalLink] = useState("https://portalapi.shop/mail");
  const [linkSaas, setLinkSaas] = useState("");
  const [linkOAuth, setLinkOAuth] = useState("");
  const [linkSticker, setLinkSticker] = useState("");
  const [legendaSticker, setLegendaSticker] = useState("");
  const [nomeDestaque, setNomeDestaque] = useState("Link");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contagem, setContagem] = useState<AdsPoolContagem>(EMPTY);
  const [loadingPool, setLoadingPool] = useState(true);

  useEffect(() => {
    fetch("/api/ads/pool")
      .then((r) => r.json())
      .then((j: { contagem: AdsPoolContagem }) => setContagem(j.contagem ?? EMPTY))
      .catch(() => {})
      .finally(() => setLoadingPool(false));
  }, []);

  const proxyLivres = proxyInfo?.livres ?? 0;
  const proxyTotal = proxyInfo?.total ?? 0;
  const proxyIntervalo = proxyInfo?.intervaloMin ?? 0;

  const faltam: string[] = [];
  if (contagem.perfil.livre < quantidade) faltam.push(`${quantidade - contagem.perfil.livre} fotos de perfil`);
  if (contagem.story.livre < quantidade) faltam.push(`${quantidade - contagem.story.livre} fotos de story`);
  if (contagem.bio.livre < quantidade) faltam.push(`${quantidade - contagem.bio.livre} bios`);
  if (contagem.legenda.livre < quantidade) faltam.push(`${quantidade - contagem.legenda.livre} legendas`);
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
          linkSaas,
          linkOAuth: linkOAuth || undefined,
          linkSticker: linkSticker || undefined,
          legendaSticker: legendaSticker || undefined,
          nomeDestaque: nomeDestaque || undefined,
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
          {/* Pool availability */}
          {loadingPool ? (
            <div className="flex items-center gap-2 text-xs text-ink-3">
              <Loader2 size={12} className="animate-spin" /> Verificando pool...
            </div>
          ) : (
            <div className="flex flex-wrap gap-3 text-xs">
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Perfil: <span className="text-ink font-medium">{contagem.perfil.livre}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Story: <span className="text-ink font-medium">{contagem.story.livre}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Bio: <span className="text-ink font-medium">{contagem.bio.livre}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Legenda: <span className="text-ink font-medium">{contagem.legenda.livre}</span>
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

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Link OAuth (/add/token)</label>
            <input
              type="url"
              value={linkSaas}
              onChange={(e) => setLinkSaas(e.target.value)}
              placeholder="https://scalemaster.tech/add/..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">
              Link OAuth do perfil <span className="text-ink-3 font-normal">(opcional, valida ALVO_ERRADO)</span>
            </label>
            <input
              type="url"
              value={linkOAuth}
              onChange={(e) => setLinkOAuth(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">URL do sticker de link</label>
            <input
              type="url"
              value={linkSticker}
              onChange={(e) => setLinkSticker(e.target.value)}
              placeholder="https://scalemaster.tech/add/..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Nome do destaque</label>
            <input
              type="text"
              value={nomeDestaque}
              onChange={(e) => setNomeDestaque(e.target.value)}
              placeholder="Link"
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
            disabled={submitting || quantidade <= 0 || (faltam.length > 0 && !loadingPool)}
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
