"use client";

import { useState } from "react";
import { Loader2, Plus, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

interface NovoLoteFormProps {
  apps: { id: string; app_name: string; modo: string; contas_conectadas: number; limite_testers: number }[];
  modelos: { id: string; nome: string }[];
  proxiesLivres: number;
  onSubmit: (data: { app_id: string; modelo_id: string; quantidade: number; modo: string }) => Promise<void>;
}

export function NovoLoteForm({ apps, modelos, proxiesLivres, onSubmit }: NovoLoteFormProps) {
  const [appId, setAppId] = useState("");
  const [modeloId, setModeloId] = useState("");
  const [quantidade, setQuantidade] = useState(6);
  const [modo, setModo] = useState("completo");
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState("");

  const appSelecionado = apps.find((a) => a.id === appId);
  const vagas = appSelecionado
    ? appSelecionado.limite_testers - appSelecionado.contas_conectadas
    : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro("");

    if (!appId || !modeloId) {
      setErro("Selecione app e modelo.");
      return;
    }
    if (quantidade < 1 || quantidade > 12) {
      setErro("Quantidade: 1–12.");
      return;
    }
    if (quantidade > vagas) {
      setErro(`App tem ${vagas} vagas. Reduza a quantidade.`);
      return;
    }
    if (quantidade > proxiesLivres) {
      setErro(`${proxiesLivres} proxies livres. Reduza ou adicione proxies.`);
      return;
    }

    setLoading(true);
    try {
      await onSubmit({ app_id: appId, modelo_id: modeloId, quantidade, modo });
    } catch (err: any) {
      setErro(err.message ?? "Erro ao criar lote");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="glass-card p-4 space-y-4">
      <h3 className="text-[15px] font-semibold text-ink">Novo Lote</h3>

      <div className="space-y-3">
        {/* App */}
        <div>
          <label className="text-xs text-ink-2 block mb-1">App</label>
          <select
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            className="w-full bg-ink/5 border border-ink/10 rounded px-3 py-2 text-sm text-ink"
          >
            <option value="">Selecionar...</option>
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.app_name} ({a.contas_conectadas}/{a.limite_testers})
                {a.modo === "dev" ? " [DEV]" : ""}
              </option>
            ))}
          </select>
          {appSelecionado && (
            <div className="mt-1 text-xs text-ink-2">
              {vagas} vagas restantes
              {appSelecionado.modo === "dev" && (
                <span className="ml-2 text-yellow-400">App em modo dev</span>
              )}
            </div>
          )}
        </div>

        {/* Modelo */}
        <div>
          <label className="text-xs text-ink-2 block mb-1">Modelo</label>
          <select
            value={modeloId}
            onChange={(e) => setModeloId(e.target.value)}
            className="w-full bg-ink/5 border border-ink/10 rounded px-3 py-2 text-sm text-ink"
          >
            <option value="">Selecionar...</option>
            {modelos.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}
              </option>
            ))}
          </select>
        </div>

        {/* Quantidade */}
        <div>
          <label className="text-xs text-ink-2 block mb-1">Quantidade</label>
          <div className="flex gap-2">
            {[6, 12].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setQuantidade(n)}
                className={cn(
                  "px-4 py-2 rounded text-sm font-medium transition-colors",
                  quantidade === n
                    ? "bg-brand text-white"
                    : "bg-ink/5 text-ink-2 hover:bg-ink/10"
                )}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="mt-1 text-xs text-ink-2">
            {proxiesLivres} proxies livres
          </div>
        </div>

        {/* Modo */}
        <div>
          <label className="text-xs text-ink-2 block mb-1">Modo</label>
          <select
            value={modo}
            onChange={(e) => setModo(e.target.value)}
            className="w-full bg-ink/5 border border-ink/10 rounded px-3 py-2 text-sm text-ink"
          >
            <option value="completo">Completo (cadastro + perfil + vincular)</option>
            <option value="cadastro">Só cadastro</option>
            <option value="perfil_e_vincular">Perfil e vincular</option>
          </select>
        </div>
      </div>

      {erro && (
        <div className="flex items-center gap-2 text-red-400 text-xs">
          <AlertCircle className="w-3.5 h-3.5" />
          {erro}
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 bg-brand hover:bg-brand/90 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Plus className="w-4 h-4" />
        )}
        Criar Lote
      </button>
    </form>
  );
}
