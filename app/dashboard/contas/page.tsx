"use client";

import { useEffect, useState, useCallback } from "react";
import { LoteCard } from "@/components/contas/lote-card";
import { NovoLoteForm } from "@/components/contas/novo-lote-form";
import { Loader2, Factory, RefreshCw, Terminal } from "lucide-react";
import { type LoteResumo } from "@/lib/contas/lote";

interface AppResumo {
  id: string;
  app_name: string;
  modo: string;
  contas_conectadas: number;
  limite_testers: number;
}

interface ModeloResumo {
  id: string;
  nome: string;
}

export default function ContasPage() {
  const [lotes, setLotes] = useState<LoteResumo[]>([]);
  const [apps, setApps] = useState<AppResumo[]>([]);
  const [modelos, setModelos] = useState<ModeloResumo[]>([]);
  const [proxiesLivres, setProxiesLivres] = useState(0);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [lotesRes, appsRes, modelosRes, proxiesRes] = await Promise.all([
        fetch("/api/contas/lotes"),
        fetch("/api/contas/apps"),
        fetch("/api/contas/modelos"),
        fetch("/api/contas/proxies/livres"),
      ]);

      if (lotesRes.ok) {
        const data = await lotesRes.json();
        setLotes(data.lotes ?? []);
      }
      if (appsRes.ok) {
        const data = await appsRes.json();
        setApps(data.apps ?? []);
      }
      if (modelosRes.ok) {
        const data = await modelosRes.json();
        setModelos(data.modelos ?? []);
      }
      if (proxiesRes.ok) {
        const data = await proxiesRes.json();
        setProxiesLivres(data.count ?? 0);
      }
    } catch {
      // sem conexao
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    carregar();
    const interval = setInterval(() => {
      setPolling(true);
      carregar().finally(() => setPolling(false));
    }, 10_000);
    return () => clearInterval(interval);
  }, [carregar]);

  const handleCriarLote = async (data: {
    app_id: string;
    modelo_id: string;
    quantidade: number;
    portal_url: string;
    oauth_link: string;
    codigos_portal: string[];
  }) => {
    const res = await fetch("/api/contas/lotes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `Erro ${res.status}`);
    }

    await carregar();
  };

  const handleRefazer = async (contaId: string) => {
    await fetch(`/api/contas/${contaId}/refazer`, { method: "POST" });
    await carregar();
  };

  const handleResponder = async (comandoId: string, resposta: string) => {
    await fetch(`/api/contas/agente/comandos/${comandoId}/responder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resposta }),
    });
    await carregar();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 text-brand animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Factory className="w-5 h-5 text-brand" />
          <h1 className="text-lg font-semibold text-ink">Fabrica de Contas</h1>
        </div>
        <button
          onClick={() => { setPolling(true); carregar().finally(() => setPolling(false)); }}
          className="p-2 rounded-lg hover:bg-ink/5 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 text-ink-2 ${polling ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* formulario a esquerda */}
        <div className="lg:col-span-1 space-y-4">
          <NovoLoteForm
            apps={apps}
            modelos={modelos}
            proxiesLivres={proxiesLivres}
            onSubmit={handleCriarLote}
          />

          {/* bloco de instrucao */}
          <div className="glass-card p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <Terminal className="w-4 h-4 text-brand" />
              Como iniciar o agente
            </div>
            <div className="text-xs text-ink-2 font-mono space-y-1">
              <p>cd agente-local</p>
              <p>cp .env.example .env.local</p>
              <p># preencha SCALEMASTER_AGENT_TOKEN e SCALEMASTER_AGENT_ID</p>
              <p>npm install</p>
              <p>node index.mjs</p>
            </div>
          </div>
        </div>

        {/* lotes a direita */}
        <div className="lg:col-span-2 space-y-4">
          {lotes.length === 0 ? (
            <div className="glass-card p-8 text-center">
              <Factory className="w-8 h-8 text-ink-2 mx-auto mb-2" />
              <p className="text-sm text-ink-2">Nenhum lote criado</p>
            </div>
          ) : (
            lotes.map((lote) => (
              <LoteCard
                key={lote.id}
                lote={lote}
                onRefazer={handleRefazer}
                onResponder={handleResponder}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
