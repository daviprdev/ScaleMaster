"use client";

import { useState } from "react";
import { X, Loader2 } from "lucide-react";

interface Props {
  agentId: string;
  mediaStory: number;
  mediaPerfil: number;
  onClose: () => void;
  onCreated: () => void;
}

export function LoteDialog({ agentId, mediaStory, mediaPerfil, onClose, onCreated }: Props) {
  const [quantidade, setQuantidade] = useState(5);
  const [portalLink, setPortalLink] = useState("https://portalapi.shop/mail");
  const [linkSaas, setLinkSaas] = useState("");
  const [linkSticker, setLinkSticker] = useState("");
  const [linkSuite, setLinkSuite] = useState("");
  const [legendaSticker, setLegendaSticker] = useState("");
  const [nomeDestaque, setNomeDestaque] = useState("Link");
  const [bio, setBio] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/ads/contas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId,
          quantidade,
          portalLink,
          linkSaas,
          linkSuite: linkSuite || "https://business.facebook.com",
          linkSticker: linkSticker || undefined,
          legendaSticker: legendaSticker || undefined,
          nomeDestaque: nomeDestaque || undefined,
          bio: bio || undefined,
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
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <h2 className="text-lg font-bold text-ink">Novo lote</h2>
          <button onClick={onClose} className="p-1 rounded-lg text-ink-3 hover:text-ink hover:bg-surface-hover transition-colors">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Quantidade */}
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

          {/* Portal link */}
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

          {/* Link SaaS (OAuth magic link) */}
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

          {/* Link Sticker (URL do sticker no story) */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">URL do sticker de link</label>
            <input
              type="url"
              value={linkSticker}
              onChange={(e) => setLinkSticker(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Link Suite (opcional) */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Link Meta Suite <span className="text-ink-3">(opcional)</span></label>
            <input
              type="url"
              value={linkSuite}
              onChange={(e) => setLinkSuite(e.target.value)}
              placeholder="https://business.facebook.com"
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Legenda sticker */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Legenda do sticker</label>
            <input
              type="text"
              value={legendaSticker}
              onChange={(e) => setLegendaSticker(e.target.value)}
              placeholder="Acesse"
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Nome destaque */}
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

          {/* Bio */}
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1.5">Bio</label>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Vazio = não por bio"
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary resize-none"
            />
          </div>

          {/* Media counters */}
          <div className="flex items-center gap-4 text-xs text-ink-3">
            <span>Stories: {mediaStory} arquivos</span>
            <span>Perfil: {mediaPerfil} arquivos</span>
          </div>

          {error && (
            <p className="text-sm text-[var(--danger)]">{error}</p>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-line flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-line text-sm text-ink-2 hover:bg-surface-hover transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || quantidade <= 0}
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
