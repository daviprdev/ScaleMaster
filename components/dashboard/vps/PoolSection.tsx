"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Upload,
  Image as ImageIcon,
  FileText,
  Trash2,
  Loader2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdsPoolContagem } from "@/lib/ads/types";

interface PoolMidia {
  id: string;
  tipo: "perfil" | "story";
  public_url: string;
  estado: "livre" | "usada";
  criado_em: string;
}

interface PoolTexto {
  id: string;
  tipo: "bio" | "legenda";
  texto: string;
  estado: "livre" | "usada";
  criado_em: string;
}

interface PoolData {
  midias: PoolMidia[];
  textos: PoolTexto[];
  contagem: AdsPoolContagem;
}

const EMPTY_CONTAGEM: AdsPoolContagem = {
  perfil: { livre: 0, usada: 0 },
  story: { livre: 0, usada: 0 },
  bio: { livre: 0, usada: 0 },
  legenda: { livre: 0, usada: 0 },
};

function normalizeImage(
  file: File,
  tipo: "perfil" | "story",
): Promise<File> {
  const w = tipo === "perfil" ? 1080 : 1080;
  const h = tipo === "perfil" ? 1080 : 1920;
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      const scale = Math.max(w / img.width, h / img.height);
      const sw = w / scale;
      const sh = h / scale;
      const sx = (img.width - sw) / 2;
      const sy = (img.height - sh) / 2;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error("Canvas vazio"));
          resolve(new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.85,
      );
    };
    img.onerror = () => reject(new Error("Imagem inválida"));
    img.src = URL.createObjectURL(file);
  });
}

function CountBadge({ label, livre, usada }: { label: string; livre: number; usada: number }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-3 rounded-xl bg-surface-hover min-w-[90px]">
      <span className="text-[11px] text-ink-3 uppercase tracking-wide font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <span className="text-lg font-bold text-ink tabular-nums">{livre}</span>
        {usada > 0 && (
          <span className="text-xs text-ink-3">+{usada} usadas</span>
        )}
      </div>
    </div>
  );
}

export function PoolSection() {
  const [data, setData] = useState<PoolData | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadTipo, setUploadTipo] = useState<"perfil" | "story">("perfil");
  const [textoTipo, setTextoTipo] = useState<"bio" | "legenda">("bio");
  const [textoInput, setTextoInput] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<"midias" | "textos">("midias");
  const [releasing, setReleasing] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const fetchPool = useCallback(async () => {
    try {
      const res = await fetch("/api/ads/pool");
      if (!res.ok) throw new Error("Erro ao carregar pool");
      setData(await res.json() as PoolData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchPool(); }, [fetchPool]);

  const contagem = data?.contagem ?? EMPTY_CONTAGEM;

  const handleUpload = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setUploading(true);
    setError(null);
    try {
      const normalized = await Promise.all(
        Array.from(files).map((f) => normalizeImage(f, uploadTipo)),
      );
      const form = new FormData();
      form.append("tipo", uploadTipo);
      for (const f of normalized) form.append("files", f);
      const res = await fetch("/api/ads/pool/upload", { method: "POST", body: form });
      const json = await res.json() as { uploaded: unknown[]; errors: string[] };
      if (!res.ok) throw new Error((json as unknown as Record<string, string>).error ?? "Erro");
      if (json.errors?.length) setError(json.errors.join("; "));
      fetchPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro no upload");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleAddTextos = async () => {
    const lines = textoInput
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;
    setError(null);
    try {
      const res = await fetch("/api/ads/pool/textos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: textoTipo, textos: lines }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error((j as Record<string, string>).error ?? "Erro");
      }
      setTextoInput("");
      fetchPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao adicionar");
    }
  };

  const handleDeleteTexto = async (id: string) => {
    setDeleting(id);
    try {
      await fetch(`/api/ads/pool/textos?id=${id}`, { method: "DELETE" });
      fetchPool();
    } finally {
      setDeleting(null);
    }
  };

  const handleReleaseAll = async (tabela: "ads_midias" | "ads_textos") => {
    setReleasing(true);
    try {
      await fetch("/api/ads/pool/liberar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tabela, liberarTudo: true }),
      });
      fetchPool();
    } finally {
      setReleasing(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-5 flex items-center justify-center h-20">
        <Loader2 className="animate-spin text-ink-3" size={20} />
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-surface overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-surface-hover transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-surface-hover flex items-center justify-center">
            <ImageIcon size={20} className="text-primary" />
          </div>
          <div className="text-left">
            <span className="text-sm font-semibold text-ink">Pool de Mídias e Textos</span>
            <div className="flex items-center gap-3 mt-0.5">
              <span className="text-xs text-ink-3">
                {contagem.perfil.livre} perfis · {contagem.story.livre} stories · {contagem.bio.livre} bios · {contagem.legenda.livre} legendas
              </span>
            </div>
          </div>
        </div>
        {expanded ? <ChevronUp size={16} className="text-ink-3" /> : <ChevronDown size={16} className="text-ink-3" />}
      </button>

      {expanded && (
        <div className="border-t border-line">
          {/* Contadores */}
          <div className="px-5 py-4 flex flex-wrap gap-3">
            <CountBadge label="Perfil" livre={contagem.perfil.livre} usada={contagem.perfil.usada} />
            <CountBadge label="Story" livre={contagem.story.livre} usada={contagem.story.usada} />
            <CountBadge label="Bio" livre={contagem.bio.livre} usada={contagem.bio.usada} />
            <CountBadge label="Legenda" livre={contagem.legenda.livre} usada={contagem.legenda.usada} />
            <button
              onClick={fetchPool}
              className="self-center p-2 rounded-lg text-ink-3 hover:text-ink hover:bg-surface-hover transition-colors"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {/* Tabs */}
          <div className="px-5 flex items-center gap-1 border-b border-line">
            <button
              onClick={() => setTab("midias")}
              className={cn(
                "px-3 py-2 text-xs font-medium border-b-2 transition-colors -mb-px",
                tab === "midias" ? "border-primary text-primary" : "border-transparent text-ink-3 hover:text-ink",
              )}
            >
              <ImageIcon size={12} className="inline mr-1" />
              Mídias
            </button>
            <button
              onClick={() => setTab("textos")}
              className={cn(
                "px-3 py-2 text-xs font-medium border-b-2 transition-colors -mb-px",
                tab === "textos" ? "border-primary text-primary" : "border-transparent text-ink-3 hover:text-ink",
              )}
            >
              <FileText size={12} className="inline mr-1" />
              Textos
            </button>
          </div>

          {tab === "midias" && (
            <div className="p-5 space-y-4">
              {/* Upload */}
              <div className="flex items-center gap-3">
                <select
                  value={uploadTipo}
                  onChange={(e) => setUploadTipo(e.target.value as "perfil" | "story")}
                  className="px-3 py-2 rounded-xl border border-line bg-transparent text-xs text-ink focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="perfil">Foto de perfil</option>
                  <option value="story">Foto de story</option>
                </select>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => handleUpload(e.target.files)}
                />
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl border border-line text-xs text-ink-2 hover:bg-surface-hover transition-colors disabled:opacity-50"
                >
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {uploading ? "Enviando..." : "Upload (max 20)"}
                </button>
                {(contagem.perfil.usada > 0 || contagem.story.usada > 0) && (
                  <button
                    onClick={() => handleReleaseAll("ads_midias")}
                    disabled={releasing}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs text-[var(--warning)] hover:bg-[var(--warning-soft)] transition-colors"
                  >
                    <RefreshCw size={12} />
                    Liberar usadas
                  </button>
                )}
              </div>
              <p className="text-[11px] text-ink-3">
                Imagens normalizadas para {uploadTipo === "perfil" ? "1080x1080" : "1080x1920"}, JPG 85%.
              </p>

              {/* Thumbnails grid */}
              <div className="grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 gap-2">
                {(data?.midias ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      "relative group rounded-lg overflow-hidden border",
                      m.estado === "usada" ? "border-[var(--warning)] opacity-60" : "border-line",
                    )}
                  >
                    <img
                      src={m.public_url}
                      alt={m.tipo}
                      className={cn(
                        "w-full aspect-square object-cover",
                        m.tipo === "story" && "aspect-[9/16]",
                      )}
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="text-[10px] text-white font-medium">{m.tipo} · {m.estado}</span>
                    </div>
                  </div>
                ))}
                {(data?.midias ?? []).length === 0 && (
                  <div className="col-span-full py-8 text-center text-xs text-ink-3">Nenhuma mídia no pool</div>
                )}
              </div>
            </div>
          )}

          {tab === "textos" && (
            <div className="p-5 space-y-4">
              {/* Add textos */}
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <select
                    value={textoTipo}
                    onChange={(e) => setTextoTipo(e.target.value as "bio" | "legenda")}
                    className="px-3 py-2 rounded-xl border border-line bg-transparent text-xs text-ink focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="bio">Bio</option>
                    <option value="legenda">Legenda do sticker</option>
                  </select>
                  {(contagem.bio.usada > 0 || contagem.legenda.usada > 0) && (
                    <button
                      onClick={() => handleReleaseAll("ads_textos")}
                      disabled={releasing}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs text-[var(--warning)] hover:bg-[var(--warning-soft)] transition-colors"
                    >
                      <RefreshCw size={12} />
                      Liberar usados
                    </button>
                  )}
                </div>
                <textarea
                  rows={4}
                  value={textoInput}
                  onChange={(e) => setTextoInput(e.target.value)}
                  placeholder="Um texto por linha. Aceita acentos e emoji."
                  className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary resize-none font-mono"
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-ink-3">
                    {[...textoInput].filter((c) => c === "\n").length + (textoInput.trim() ? 1 : 0)} linhas
                  </span>
                  <button
                    onClick={handleAddTextos}
                    disabled={!textoInput.trim()}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-primary text-white text-xs font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    Adicionar
                  </button>
                </div>
              </div>

              {/* Textos list */}
              <div className="space-y-1">
                {(data?.textos ?? []).map((t) => (
                  <div
                    key={t.id}
                    className={cn(
                      "flex items-center gap-3 px-3 py-2 rounded-lg",
                      t.estado === "usada" ? "bg-[var(--warning-soft)] opacity-70" : "bg-surface-hover",
                    )}
                  >
                    <span className={cn(
                      "text-[10px] px-1.5 py-0.5 rounded font-medium uppercase",
                      t.tipo === "bio" ? "bg-primary/20 text-primary" : "bg-[var(--success-soft)] text-[var(--success)]",
                    )}>
                      {t.tipo}
                    </span>
                    <span className="flex-1 text-xs text-ink truncate">{t.texto}</span>
                    <span className="text-[10px] text-ink-3">{t.estado}</span>
                    {t.estado === "livre" && (
                      <button
                        onClick={() => handleDeleteTexto(t.id)}
                        disabled={deleting === t.id}
                        className="p-1 rounded text-ink-3 hover:text-[var(--danger)] transition-colors"
                      >
                        {deleting === t.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      </button>
                    )}
                  </div>
                ))}
                {(data?.textos ?? []).length === 0 && (
                  <div className="py-8 text-center text-xs text-ink-3">Nenhum texto no pool</div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="px-5 pb-4">
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-xs">
                <X size={12} />
                <span className="flex-1">{error}</span>
                <button onClick={() => setError(null)} className="p-0.5 hover:opacity-70">
                  <X size={10} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
