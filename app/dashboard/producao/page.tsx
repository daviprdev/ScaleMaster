"use client";

import * as React from "react";
import Link from "next/link";
import { Layers, Server } from "lucide-react";
import { Banner, Button, EmptyState, PageHeader, Skeleton, StatTile } from "@/components/ui";
import { ModelosPanel } from "@/components/dashboard/producao/ModelosPanel";
import { ListaProducaoPanel } from "@/components/dashboard/producao/ListaProducaoPanel";
import { LoteProducaoDialog } from "@/components/dashboard/producao/LoteProducaoDialog";
import { loadProducao, type ProducaoData } from "@/lib/producao/client";
import { resumoProducao } from "@/lib/producao/painel";

// A aba acompanha o mesmo ritmo do polling da Contas VPS.
const POLL_MS = 3000;

/**
 * Aba Produção: modelos de conta (pools de mídia e texto) e apps Meta; o lote
 * da aba Contas VPS consome daqui. SQL em supabase/producao.sql.
 */
export default function ProducaoPage() {
  const [data, setData] = React.useState<ProducaoData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loteAberto, setLoteAberto] = React.useState(false);
  const inFlight = React.useRef(false);

  const load = React.useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setData(await loadProducao());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      inFlight.current = false;
    }
  }, []);

  React.useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const total = resumoProducao(data?.jobs ?? []);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Automação"
        title="Produção"
        description="Modelos de conta com pools de mídia e texto, e apps Meta. As contas e o andamento ficam na aba Contas VPS."
        actions={
          <>
            <Link href="/dashboard/contas-vps" className="text-xs text-ink-3 underline hover:text-ink-2">
              ver infraestrutura
            </Link>
            <Button variant="secondary" size="sm" icon={<Server size={14} />} onClick={() => setLoteAberto(true)}>
              Enviar lote
            </Button>
          </>
        }
      />

      {error && !data ? (
        <Banner tone="danger"
          action={
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Tentar de novo
            </Button>
          }
        >
          {error}
        </Banner>
      ) : !data ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Carregando os modelos">
          <Skeleton height="56px" />
          <Skeleton height="220px" />
        </div>
      ) : (
        <>
          {error && <Banner tone="warning" onClose={() => setError(null)}>{error}</Banner>}

          {/* Card de progresso no topo: zerado sem lote ativo (item 14). */}
          <div className="grid gap-3 sm:grid-cols-4">
            <StatTile label="Rodando" value={String(total.rodando)} hint="Container ligado, etapa em andamento" />
            <StatTile label="Criadas" value={String(total.criadas)} hint="Cadastro, aquecimento e sessão prontos" />
            <StatTile label="Falhas" value={String(total.falhas)} tone="negative" hint="Pararam: Continuar retoma da etapa" />
            <StatTile label="Caídas" value={String(total.caidas)} hint="Container caiu; botão Recriar volta do zero" />
          </div>

          <p className="text-xs text-ink-3">
            Contas e envio ficam na <Link href="/dashboard/contas-vps" className="underline">aba Contas VPS</Link> — esta aba é a infraestrutura de modelos e apps.
          </p>

          {data.modelos.length === 0 && data.apps.length === 0 ? (
            <EmptyState
              icon={<Layers size={18} />}
              title="Nenhum modelo ainda"
              description="Crie o primeiro modelo e encha as pools de foto e de texto; depois cadastre o app Meta."
            />
          ) : null}

          <ModelosPanel modelos={data.modelos} apps={data.apps} available={data.available} onChanged={() => void load()} />

          <ListaProducaoPanel
            jobs={data.jobs}
            modelos={data.modelos}
            printsAberto={null}
            onAction={(job, action) => {
              // ação delegada às mesmas rotas da aba Contas VPS (fila única).
              if (action === "remover") void fetch(`/api/vps/contas/${encodeURIComponent(job.id)}`, { method: "DELETE" }).then(() => void load());
              else if (action === "continuar") void fetch(`/api/vps/contas/${encodeURIComponent(job.id)}/continuar`, { method: "POST" }).then(() => void load());
              else if (action === "recriar" || action === "refazer") setLoteAberto(false);
            }}
          />
        </>
      )}

      {data && (
        <LoteProducaoDialog open={loteAberto} modelos={data.modelos} apps={data.apps} onClose={() => setLoteAberto(false)} onSaved={() => void load()} />
      )}
    </div>
  );
}
