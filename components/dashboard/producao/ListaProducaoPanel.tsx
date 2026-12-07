"use client";

import * as React from "react";
import Link from "next/link";
import { Camera, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, Select } from "@/components/ui";
import { progresso, VPS_FLUXO } from "@/lib/vps/jobs";
import { cn } from "@/lib/utils";
import type { Modelo } from "@/lib/producao/types";
import type { VpsJob } from "@/lib/vps/types";

const STATUS_BADGE: Record<string, { tone: "success" | "warning" | "danger" | "neutral"; label: string }> = {
  queued: { tone: "neutral", label: "Na fila" },
  running: { tone: "warning", label: "Rodando" },
  done: { tone: "success", label: "Criada" },
  error: { tone: "danger", label: "Falha" },
};

/**
 * Lista por modelo (itens 15–16): foto de perfil do device, @, status, etapa,
 * print da etapa e os botões Continuar, Refazer, Recriar e Remover; filtro por
 * modelo e por status. As contas são as da fila (aba Contas VPS) com lote
 * criado pela aba Produção — da mesma emulator_jobs, então o painel reaproveita
 * os handlers da aba principal.
 */
export function ListaProducaoPanel({
  jobs,
  modelos,
  printsAberto,
  onAction,
}: {
  jobs: readonly VpsJob[];
  modelos: readonly Modelo[];
  printsAberto: string | null;
  onAction: (job: VpsJob, action: "continuar" | "refazer" | "recriar" | "remover") => void;
}) {
  const contas = jobs.filter((j) => j.kind === "nova-conta");
  const [filtroModelo, setFiltroModelo] = React.useState("");
  const [filtroStatus, setFiltroStatus] = React.useState("");
  const [removendo, setRemovendo] = React.useState<VpsJob | null>(null);
  const [recrando, setRecrando] = React.useState<VpsJob | null>(null);

  const statusValor = (j: VpsJob): string => (j.status === "done" ? "done" : j.status === "running" || j.status === "queued" ? "rodando" : "falha");
  const lista = contas.filter(
    (j) => (!filtroModelo || j.loteId === filtroModelo || filtroModelo === "todos") && (!filtroStatus || statusValor(j) === filtroStatus)
  );
  const rotulos = React.useMemo(() => new Map(VPS_FLUXO.map((s) => [s.key, s.label])), []);

  if (contas.length === 0) {
    return (
      <EmptyState
        icon={<Camera size={18} />}
        title="Nenhuma conta deste painel"
        description="Contas enviadas pelo lote aparecem na aba Contas VPS."
        action={
          <Link href="/dashboard/contas-vps" className="underline">
            Abrir a aba Contas VPS
          </Link>
        }
      />
    );
  }

  return (
    <Card
      title="Contas por modelo"
      description="Foto do device, @, status e etapa; os botões valem o mesmo que na aba Contas VPS."
      actions={
        <div className="flex gap-2">
          <Select
            label=""
            value={filtroModelo}
            onChange={(e) => setFiltroModelo(e.target.value)}
            options={[
              { value: "", label: "Todos os lotes" },
              ...modelos.map((m) => ({ value: m.id, label: m.nome })),
            ]}
          />
          <Select
            label=""
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value)}
            options={[
              { value: "", label: "Todos os status" },
              { value: "rodando", label: "Rodando" },
              { value: "done", label: "Criadas" },
              { value: "falha", label: "Falhas" },
            ]}
          />
        </div>
      }
    >
      {lista.length === 0 ? (
        <p className="text-sm text-ink-3">Nenhuma conta com esse filtro.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {lista.map((j) => {
            const p = progresso(j);
            const badge = STATUS_BADGE[j.status] ?? STATUS_BADGE.queued;
            return (
              <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                <PrintThumb jobId={j.id} etapa={"cadastro"} aberto={printsAberto} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-sm font-medium text-ink">@{j.label ?? "sem @"}</span>
                    <Badge tone={badge.tone} dot>
                      {badge.label}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-3">
                    {p.label}
                    {p.pct > 0 && p.pct < 100 ? ` · ${p.pct}%` : ""} · lote {j.loteId?.slice(0, 8) ?? "—"}
                  </p>
                </div>
                <div className="flex gap-2">
                  {j.status === "error" && (
                    <Button variant="secondary" size="sm" onClick={() => onAction(j, "continuar")}>
                      Continuar
                    </Button>
                  )}
                  {j.status === "error" && (
                    <Button variant="secondary" size="sm" onClick={() => onAction(j, "refazer")}>
                      Refazer
                    </Button>
                  )}
                  {j.status === "error" && (
                    <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => setRecrando(j)}>
                      Recriar
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => setRemovendo(j)}>
                    Remover
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={!!removendo}
        onClose={() => setRemovendo(null)}
        onConfirm={() => {
          if (removendo) onAction(removendo, "remover");
          setRemovendo(null);
        }}
        title={`Remover @${removendo?.label ?? ""}?`}
        description="Sai da lista e da fila. Se o container existe, a VPS apaga container e volume. Não dá para desfazer."
        confirmLabel="Remover"
      />
      <ConfirmDialog
        open={!!recrando}
        onClose={() => setRecrando(null)}
        onConfirm={() => {
          if (recrando) onAction(recrando, "recriar");
          setRecrando(null);
        }}
        title={`Recriar @${recrando?.label ?? ""}?`}
        description="A conta descartada sai e uma nova entra na fila do mesmo lote, do zero: device, proxy e pessoa novos."
        confirmLabel="Recriar"
      />
    </Card>
  );
}

function PrintThumb({ jobId, etapa, aberto }: { jobId: string; etapa: string; aberto: string | null }) {
  const src = `/api/vps/estruturacoes/${jobId}/prints/${etapa}`;
  return (
    <Dialog open={aberto === jobId} onClose={() => {}} title="Print da etapa" className="max-w-2xl">
      <img src={src} alt="Print da etapa" className="w-full rounded-xl" />
    </Dialog>
  );
}
