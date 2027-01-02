"use client";

import * as React from "react";
import { Banner, Button, EmptyState, Skeleton, Tabs } from "@/components/ui";
import { ListVideo, VideoOff } from "lucide-react";
import { fmtInt } from "@/components/dashboard/queue-insights/format";
import type { AutoQueueResponse, AutoVideo, FilaVideo } from "@/lib/fila/types";
import { orderFila, type FilaOrder } from "@/lib/fila/stats";
import { DeleteVideoDialog } from "./DeleteVideoDialog";
import { FilaVideoRow } from "./FilaVideoRow";
import { OrderSelect } from "./OrderSelect";
import { PagedList } from "./PagedList";

const REFRESH_MS = 60_000;

async function readQueue(res: Response, fallback: string): Promise<AutoQueueResponse> {
  const body = (await res.json().catch(() => null)) as (AutoQueueResponse & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? fallback);
  return body;
}

const inQueue = (v: AutoVideo) => v.state === "active";

function when(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function intervalLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : "", m ? `${m}min` : ""].filter(Boolean).join(" ");
}

const posts = (n: number) => (n === 1 ? "1 post" : `${fmtInt(n)} posts`);

function videoNote(v: AutoVideo, matureHours: number): string {
  const since = v.since ? ` · ${when(v.since)}` : "";
  switch (v.state) {
    case "active":
      if (!v.posts) return "Ainda não postou";
      return v.countedPosts ? `Média de ${posts(v.countedPosts)}` : `Média aparece ${matureHours}h depois do post`;
    case "off":
      return `Desligado por você${since}`;
    case "cut":
      return `Saiu pela métrica antiga${since}`;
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
    avgViews: v.avgViews,
    pausedAt: inQueue(v) ? null : (v.since ?? "blocked"),
  };
}

/** Uma fila automática do Postar: os vídeos ativos e os desativados, com o liga/desliga de cada um. */
export function AutoQueueView({ queueId, onPreview }: { queueId: string; onPreview: (video: FilaVideo) => void }) {
  const [queue, setQueue] = React.useState<AutoQueueResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<"active" | "off">("active");
  // Abre no candidato a sair (ativos) e no candidato a voltar (desativados).
  const [orders, setOrders] = React.useState<Record<"active" | "off", FilaOrder>>({ active: "avg-asc", off: "avg-desc" });
  /** Id do vídeo sendo salvo. */
  const [saving, setSaving] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<FilaVideo | null>(null);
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

  const removed = (id: string) => {
    versionRef.current++;
    setQueue((q) => (q ? { ...q, videos: q.videos.filter((v) => v.id !== id) } : q));
    void load(true);
  };

  const toggle = async (v: AutoVideo) => {
    if (saving) return;
    versionRef.current++;
    setSaving(v.id);
    setSaveError(null);
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: v.id, active: !inQueue(v) }),
      });
      setQueue(await readQueue(res, "Não foi possível salvar. Tente de novo."));
    } catch (e) {
      setSaveError((e as Error).message);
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
  const off = queue.videos.filter((v) => !inQueue(v));
  const order = orders[tab];
  const shown = orderFila(tab === "active" ? active : off, order);

  return (
    <div className="flex flex-col gap-5">
      {queue.paused && (
        <Banner tone="warning">
          Fila pausada. Nada é publicado nem atualizado até você retomar em Postar, Campanhas Ativas.
        </Banner>
      )}

      <div className="glass-card p-4">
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
          Para tirar um vídeo da fila, desligue ele aqui.
        </p>
      )}

      {shown.length > 1 && <OrderSelect value={order} onChange={(o) => setOrders((all) => ({ ...all, [tab]: o }))} />}

      {shown.length === 0 ? (
        tab === "active" ? (
          <EmptyState
            icon={<VideoOff size={18} />}
            title="Nenhum vídeo ativo"
            description="A fila está sem publicar. Religue um vídeo em Desativados ou adicione vídeos novos na pasta."
          />
        ) : (
          <EmptyState
            icon={<ListVideo size={18} />}
            title="Nenhum vídeo desativado"
            description="O vídeo que você desligar em Ativos aparece aqui."
          />
        )
      ) : (
        <PagedList key={`${tab}:${order}`} items={shown}>
          {(v) => (
            <FilaVideoRow
              key={v.id}
              video={toRow(v)}
              note={videoNote(v, queue.matureHours)}
              offLabel="Desligado"
              busy={saving === v.id}
              disabled={!!saving || v.state === "blocked"}
              onToggle={() => void toggle(v)}
              onPreview={onPreview}
              onDelete={setDeleting}
            />
          )}
        </PagedList>
      )}

      <DeleteVideoDialog video={deleting} onClose={() => setDeleting(null)} onDeleted={removed} />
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
