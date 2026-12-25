"use client";

import * as React from "react";
import { Banner, Button, EmptyState, Input, Skeleton, Tabs } from "@/components/ui";
import { ListVideo, VideoOff } from "lucide-react";
import { fmtInt } from "@/components/dashboard/queue-insights/format";
import { parseMinViews } from "@/lib/fila/auto";
import type { AutoQueueResponse, AutoVideo, FilaVideo } from "@/lib/fila/types";
import { FilaVideoRow } from "./FilaVideoRow";

const REFRESH_MS = 60_000;

async function readQueue(res: Response, fallback: string): Promise<AutoQueueResponse> {
  const body = (await res.json().catch(() => null)) as (AutoQueueResponse & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? fallback);
  return body;
}

const inQueue = (v: AutoVideo) => v.state === "evaluating" || v.state === "approved";

function when(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function intervalLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : "", m ? `${m}min` : ""].filter(Boolean).join(" ");
}

const posts = (n: number) => (n === 1 ? "1 post" : `${fmtInt(n)} posts`);

function videoNote(v: AutoVideo, q: AutoQueueResponse): string {
  switch (v.state) {
    case "evaluating":
      if (!v.testedPosts) return "Em teste: ainda não postou";
      // Cada postagem é medida matureHours depois de publicada.
      return `Em teste: ${fmtInt(Math.min(v.testedPosts, q.testPosts))} de ${q.testPosts} postagens · ${fmtInt(v.countedPosts)} com views medidas`;
    case "approved":
      return `Aprovado · média de ${posts(v.countedPosts)}`;
    case "cut":
      return `Abaixo de ${fmtInt(q.minViews)} · média de ${posts(v.countedPosts)}${v.since ? ` · saiu ${when(v.since)}` : ""}`;
    case "off":
      return `Desligado por você${v.since ? ` · ${when(v.since)}` : ""}`;
    case "blocked":
      return v.publicUrl ? "A legenda passa do limite do Instagram" : "Vídeo sem arquivo";
  }
}

function toRow(v: AutoVideo): FilaVideo {
  return {
    id: v.id,
    publicUrl: v.publicUrl,
    caption: v.caption,
    createdAt: null,
    posts: v.posts,
    views: v.views,
    // Para baixo: 49,6 com métrica 50 não pode aparecer como 50 num descartado.
    avgViews: v.avgViews === null ? null : Math.floor(v.avgViews),
    pausedAt: inQueue(v) ? null : (v.since ?? "blocked"),
  };
}

/** Uma fila automática do Postar: a métrica obrigatória e os vídeos ativos e desativados. */
export function AutoQueueView({ queueId, onPreview }: { queueId: string; onPreview: (video: FilaVideo) => void }) {
  const [queue, setQueue] = React.useState<AutoQueueResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<"active" | "off">("active");
  /** "metric" ou o id do vídeo sendo salvo. */
  const [saving, setSaving] = React.useState<string | null>(null);
  const [metric, setMetric] = React.useState<string | null>(null);
  // Resposta de leitura pedida antes de uma gravação não volta a tela no tempo.
  const versionRef = React.useRef(0);

  const url = `/api/fila/auto/${encodeURIComponent(queueId)}`;

  const load = React.useCallback(async (silent = false) => {
    const version = versionRef.current;
    if (!silent) setError(null);
    try {
      const next = await readQueue(await fetch(url, { cache: "no-store" }), "Não foi possível ler essa fila. Tente de novo.");
      if (version === versionRef.current) setQueue(next);
    } catch (e) {
      if (!silent) setError((e as Error).message);
    }
  }, [url]);

  React.useEffect(() => {
    void load();
    const t = setInterval(() => void load(true), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const save = async (key: string, body: object): Promise<boolean> => {
    if (saving) return false;
    versionRef.current++;
    setSaving(key);
    setSaveError(null);
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setQueue(await readQueue(res, "Não foi possível salvar. Tente de novo."));
      return true;
    } catch (e) {
      setSaveError((e as Error).message);
      return false;
    } finally {
      setSaving(null);
    }
  };

  if (error && !queue) {
    return (
      <Banner tone="danger" action={<Button variant="secondary" size="sm" onClick={() => void load()}>Tentar de novo</Button>}>
        {error}
      </Banner>
    );
  }
  if (!queue) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Carregando a fila">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} height="100px" radius="12px" />)}
      </div>
    );
  }

  const active = queue.videos.filter(inQueue);
  const approved = active.filter((v) => v.state === "approved").length;
  const off = queue.videos.filter((v) => !inQueue(v));
  const shown = tab === "active" ? active : off;
  const typed = metric ?? String(queue.minViews);
  const parsed = parseMinViews(typed);
  const changed = parsed !== queue.minViews;

  return (
    <div className="flex flex-col gap-5">
      {queue.paused && (
        <Banner tone="warning">
          Fila pausada. Nada é publicado nem atualizado até você retomar em Postar, Campanhas Ativas.
        </Banner>
      )}

      <div className="glass-card flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
        <form
          className="flex items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (parsed !== null && changed && (await save("metric", { min_views: parsed }))) setMetric(null);
          }}
        >
          <Input
            label="Métrica obrigatória (média de views)"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={typed}
            onChange={(e) => setMetric(e.target.value)}
            className="h-10"
          />
          <Button type="submit" variant="secondary" disabled={parsed === null || !changed || !!saving}>
            {saving === "metric" ? "Salvando" : "Salvar"}
          </Button>
        </form>
        <dl className="grid grid-cols-3 gap-x-6 gap-y-1 text-sm">
          <Fact label="Contas" value={fmtInt(queue.accountCount)} />
          <Fact label="Intervalo" value={intervalLabel(queue.intervalMinutes)} />
          <Fact label="Próximo post" value={queue.paused || !queue.nextAt ? "—" : when(queue.nextAt)} />
        </dl>
      </div>

      {saveError && (
        <Banner tone="danger" onClose={() => setSaveError(null)}>
          {saveError}
        </Banner>
      )}

      <Tabs
        tabs={[
          { value: "active", label: "Ativos", count: active.length },
          { value: "off", label: "Desativados", count: off.length },
        ]}
        value={tab}
        onChange={(v) => setTab(v as "active" | "off")}
      />

      {tab === "active" && active.length > 0 && (
        <p className="text-sm text-ink-2">
          {approved === 1 ? "1 aprovado" : `${fmtInt(approved)} aprovados`} e {fmtInt(active.length - approved)} em teste.
          Cada vídeo é julgado com {queue.testPosts} postagens, {queue.matureHours}h depois de cada uma.
        </p>
      )}

      {shown.length === 0 ? (
        tab === "active" ? (
          <EmptyState
            icon={<VideoOff size={18} />}
            title="Nenhum vídeo ativo"
            description="A fila está sem publicar. Diminua a métrica, religue um vídeo ou adicione vídeos novos na pasta."
          />
        ) : (
          <EmptyState
            icon={<ListVideo size={18} />}
            title="Nenhum vídeo desativado"
            description={`Vídeo com média abaixo de ${fmtInt(queue.minViews)} views sai da fila sozinho e aparece aqui.`}
          />
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((v) => (
            <FilaVideoRow
              key={v.id}
              video={toRow(v)}
              position={v.position ?? undefined}
              note={videoNote(v, queue)}
              offLabel={v.state === "cut" ? "Descartado" : "Desligado"}
              busy={saving === v.id}
              disabled={!!saving || v.state === "blocked"}
              onToggle={() => void save(v.id, { video_id: v.id, active: !inQueue(v) })}
              onPreview={onPreview}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="font-mono tabular-nums text-ink">{value}</dd>
    </div>
  );
}
