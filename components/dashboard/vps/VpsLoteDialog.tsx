"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { X, Loader2, AlertCircle, AlertTriangle, CheckCircle2, XCircle, Zap } from "lucide-react";
import type { AdsAgentProxyInfo, AdsModelo, AdsAppMeta } from "@/lib/ads/types";

interface ProxyResult {
  line: string;
  ok: boolean;
  ip: string | null;
  country: string | null;
  error?: string;
  warning?: string;
}

function parseProxy(line: string) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (/^(https?|socks[45]):\/\//.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return { host: url.hostname, port: url.port, user: url.username ? decodeURIComponent(url.username) : "", raw: trimmed };
    } catch { return null; }
  }
  const parts = trimmed.split(":");
  if (parts.length >= 4) return { host: parts[0], port: parts[1], user: parts[2], raw: trimmed };
  if (parts.length === 2) return { host: parts[0], port: parts[1], user: "", raw: trimmed };
  return null;
}

function pKey(p: { host: string; port: string; user: string }) {
  return `${p.host}:${p.port}:${p.user}`;
}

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

  // ── Proxy textarea ──
  const [proxyText, setProxyText] = useState("");
  const [proxyResults, setProxyResults] = useState<ProxyResult[]>([]);
  const [testing, setTesting] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const appsAtivos = apps.filter((a) => a.ativo);
  const modelosAtivos = modelos.filter((m) => m.ativo);
  const selectedApp = appsAtivos.find((a) => a.id === appId) ?? null;

  useEffect(() => {
    if (appsAtivos.length > 0 && !appId) setAppId(appsAtivos[0].id);
  }, [appsAtivos, appId]);

  useEffect(() => {
    if (selectedApp) setLinkSticker(selectedApp.linkAdd);
  }, [selectedApp]);

  useEffect(() => {
    if (!modeloId) { setModeloPool(null); setLoadingPool(false); return; }
    const m = modelos.find((x) => x.id === modeloId);
    if (m) { setModeloPool(m.pool); setLoadingPool(false); }
  }, [modeloId, modelos]);

  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  // ── Proxy parsing ──
  const proxyLines = proxyText.split("\n").map((l) => l.trim()).filter(Boolean);
  const proxyParsed = proxyLines.map(parseProxy);

  const dupeIndices = new Set<number>();
  {
    const seen = new Map<string, number>();
    proxyParsed.forEach((p, i) => {
      if (!p) return;
      const key = pKey(p);
      if (seen.has(key)) {
        dupeIndices.add(seen.get(key)!);
        dupeIndices.add(i);
      } else {
        seen.set(key, i);
      }
    });
  }

  const hasProxies = proxyLines.length > 0;
  const proxyCountMatch = proxyLines.length === quantidade;
  const hasInvalidFormat = proxyParsed.some((p) => p === null);
  const hasDupes = dupeIndices.size > 0;
  const hasDeadProxy = proxyResults.length > 0 && proxyResults.some((r) => !r.ok);
  const proxyBlock = hasProxies && (!proxyCountMatch || hasInvalidFormat || hasDupes || hasDeadProxy);

  // ── Config proxy (fallback — only when dialog field empty) ──
  const proxyLivres = proxyInfo?.livres ?? 0;
  const proxyTotal = proxyInfo?.total ?? 0;
  const proxyIntervalo = proxyInfo?.intervaloMin ?? 0;
  const showConfigProxy = !hasProxies;

  const faltam: string[] = [];
  if (modeloPool) {
    if (modeloPool.perfil === 0) faltam.push("fotos de perfil");
    if (modeloPool.story === 0) faltam.push("fotos de story");
  }
  if (showConfigProxy && proxyTotal > 0 && proxyLivres < quantidade) faltam.push(`${quantidade - proxyLivres} proxies`);

  // ── Test proxies via agent ──
  const handleTest = useCallback(async () => {
    if (proxyLines.length === 0) return;
    setTesting(true);
    setProxyResults([]);
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    try {
      const res = await fetch("/api/ads/test-proxies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId, proxies: proxyLines }),
      });
      if (!res.ok) { setTesting(false); return; }
      const data = await res.json() as { testId?: string };
      if (!data.testId) { setTesting(false); return; }

      pollRef.current = setInterval(async () => {
        try {
          const r = await fetch(`/api/ads/test-proxies?testId=${data.testId}`);
          if (!r.ok) return;
          const d = await r.json() as { status: string; results?: ProxyResult[] };
          if (d.status === "done" && d.results) {
            setProxyResults(d.results);
            setTesting(false);
            if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
          }
        } catch {}
      }, 2000);

      // Timeout: stop polling after 5 minutes
      setTimeout(() => {
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        setTesting(false);
      }, 300000);
    } catch {
      setTesting(false);
    }
  }, [agentId, proxyLines]);

  // ── Submit ──
  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const proxiesPayload = hasProxies
        ? proxyLines.map((line) => {
            const result = proxyResults.find((r) => r.line === line);
            return { line, ip: result?.ip ?? null };
          })
        : undefined;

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
          proxies: proxiesPayload,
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

  const proxyCountColor = !hasProxies ? "text-ink-3" : proxyCountMatch ? "text-[var(--success)]" : "text-[var(--danger)]";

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
            </div>
          )}

          {faltam.length > 0 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-xs">
              <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Faltam: {faltam.join(", ")}. Adicione no pool antes de criar o lote.</span>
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

          {/* ── Proxy textarea ── */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-ink-2">Proxies</label>
              <span className={`text-xs font-medium ${proxyCountColor}`}>
                {proxyLines.length} de {quantidade} proxies
              </span>
            </div>
            <textarea
              value={proxyText}
              onChange={(e) => { setProxyText(e.target.value); setProxyResults([]); }}
              placeholder={"host:porta:usuário:senha\nou http://user:pass@host:port\nUma por linha, uma por conta"}
              rows={5}
              className="w-full px-3 py-2.5 rounded-xl border border-line bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-primary font-mono text-[12px] resize-y"
            />
            {/* Format errors per line */}
            {hasProxies && hasInvalidFormat && (
              <div className="mt-1.5 text-xs text-[var(--danger)]">
                {proxyParsed.map((p, i) => p === null ? (
                  <div key={i}>Linha {i + 1}: formato inválido</div>
                ) : null)}
              </div>
            )}
            {/* Duplicates */}
            {hasDupes && (
              <div className="mt-1.5 text-xs text-[var(--danger)]">
                {Array.from(dupeIndices).sort((a, b) => a - b).map((i) => (
                  <div key={i}>Linha {i + 1}: duplicada ({proxyParsed[i] ? pKey(proxyParsed[i]!) : "?"})</div>
                ))}
              </div>
            )}
            {/* Count mismatch */}
            {hasProxies && !proxyCountMatch && !hasInvalidFormat && !hasDupes && (
              <div className="mt-1.5 text-xs text-[var(--danger)]">
                {proxyLines.length < quantidade
                  ? `Faltam ${quantidade - proxyLines.length} proxies`
                  : `${proxyLines.length - quantidade} proxies sobrando`}
              </div>
            )}
            {/* Test button + results */}
            {hasProxies && proxyCountMatch && !hasInvalidFormat && !hasDupes && (
              <div className="mt-2 space-y-2">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs text-ink-2 hover:bg-surface-hover transition-colors disabled:opacity-50"
                >
                  {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                  {testing ? "Testando..." : "Testar todas"}
                </button>
                {/* Results */}
                {proxyResults.length > 0 && (
                  <div className="space-y-1">
                    {proxyResults.map((r, i) => (
                      <div key={i} className={`flex items-center gap-2 text-xs px-2 py-1 rounded-lg ${r.ok ? "bg-[var(--success-soft)]" : "bg-[var(--danger-soft)]"}`}>
                        {r.ok ? <CheckCircle2 size={12} className="text-[var(--success)] flex-shrink-0" /> : <XCircle size={12} className="text-[var(--danger)] flex-shrink-0" />}
                        <span className="font-mono text-[11px] truncate flex-1">
                          {proxyParsed[i] ? `${proxyParsed[i]!.host}:${proxyParsed[i]!.port}` : r.line.slice(0, 30)}
                        </span>
                        {r.ip && <span className="text-ink font-medium">{r.ip}</span>}
                        {r.country && <span className="text-ink-3">{r.country}</span>}
                        {r.error && <span className="text-[var(--danger)]">{r.error}</span>}
                        {r.warning && <span className="text-[var(--warning)]">{r.warning}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Config proxy warnings — only when no dialog proxies */}
          {showConfigProxy && proxyTotal === 0 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--warning-soft,var(--warning)/.1)] text-[var(--warning)] text-xs">
              <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Nenhuma proxy configurada no agente — contas sairão sem proxy.</span>
            </div>
          )}

          {showConfigProxy && proxyIntervalo > 0 && proxyIntervalo < 15 && !loadingPool && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-[var(--warning-soft,var(--warning)/.1)] text-[var(--warning)] text-xs">
              <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
              <span>Rotação de {proxyIntervalo} min menor que o ciclo médio (~15 min).</span>
            </div>
          )}

          {showConfigProxy && proxyTotal > 0 && !loadingPool && (
            <div className="flex flex-wrap gap-3 text-xs">
              <span className="px-2 py-1 rounded-lg bg-surface-hover text-ink-3">
                Proxies config: <span className="text-ink font-medium">{proxyLivres}/{proxyTotal}</span>
              </span>
            </div>
          )}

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
            disabled={submitting || quantidade <= 0 || !appId || (faltam.length > 0 && !loadingPool) || proxyBlock}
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
