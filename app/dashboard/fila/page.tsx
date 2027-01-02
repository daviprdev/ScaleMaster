"use client";

import * as React from "react";
import Link from "next/link";
import { ListX, VideoOff } from "lucide-react";
import { Banner, Button, Dialog, EmptyState, PageHeader, Select, Skeleton } from "@/components/ui";
import { fmtInt } from "@/components/dashboard/queue-insights/format";
import { AutoQueueView } from "@/components/dashboard/fila/AutoQueueView";
import { DeleteVideoDialog } from "@/components/dashboard/fila/DeleteVideoDialog";
import { FilaVideoRow, captionLine } from "@/components/dashboard/fila/FilaVideoRow";
import { OrderSelect } from "@/components/dashboard/fila/OrderSelect";
import { PagedList } from "@/components/dashboard/fila/PagedList";
import { orderFila, sortFilaVideos, type FilaOrder } from "@/lib/fila/stats";
import type { FilaFolderResponse, FilaListResponse, FilaVideo } from "@/lib/fila/types";

// A tela lembra a última escolha: id da pasta, ou "auto:<id>" numa fila automática (localStorage pode não existir: janela anônima, bloqueio).
const FOLDER_KEY = "fila:pasta";

function readSavedFolder(): string | null {
  try {
    return window.localStorage.getItem(FOLDER_KEY);
  } catch {
    return null;
  }
}

function saveFolder(id: string) {
  try {
    window.localStorage.setItem(FOLDER_KEY, id);
  } catch {
    /* sem armazenamento: a tela só não lembra da escolha */
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

const AUTO_PREFIX = "auto:";

/** "24/12": distingue duas filas automáticas da mesma pasta. */
function dayMonth(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** Atualiza a pausa de um vídeo e o contador do resumo. */
function withPaused(data: FilaFolderResponse, id: string, pausedAt: string | null): FilaFolderResponse {
  const videos = data.videos.map((v) => (v.id === id ? { ...v, pausedAt } : v));
  return { ...data, videos, summary: { ...data.summary, paused: videos.filter((v) => v.pausedAt).length } };
}

/**
 * Aba Fila. Fila automática do Postar: AutoQueueView, com os vídeos ativos e os
 * desativados (docs/fila-automatica.md). Fila comum (Modo Ciclo, fila ideal), no
 * desenho do print de referência: escolhe uma pasta com fila rodando e vê cada vídeo dela com posts, média por post e views nas filas da
 * pasta. O liga/desliga tira o vídeo da fila até ser
 * reativado. Regras em docs/fila-pausa.md.
 */
export default function FilaPage() {
  const [list, setList] = React.useState<FilaListResponse | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [folderId, setFolderId] = React.useState<string | null>(null);
  const [data, setData] = React.useState<FilaFolderResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState<ReadonlySet<string>>(new Set());
  const [toggleError, setToggleError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<Pick<FilaVideo, "id" | "publicUrl" | "caption"> | null>(null);
  const [deleting, setDeleting] = React.useState<FilaVideo | null>(null);
  const [order, setOrder] = React.useState<FilaOrder>("views-asc");
  // Só a resposta do último pedido entra na tela (troca rápida de pasta).
  const requestRef = React.useRef(0);

  const loadList = React.useCallback(async () => {
    setListError(null);
    try {
      const res = await fetch("/api/fila", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res, "Não foi possível carregar as filas. Tente de novo."));
      const next = (await res.json()) as FilaListResponse;
      setList(next);
      const autoIds = next.autoQueues.map((q) => AUTO_PREFIX + q.id);
      const ids = new Set([...autoIds, ...next.folders.map((f) => f.id)]);
      const saved = readSavedFolder();
      setFolderId(saved && ids.has(saved) ? saved : (autoIds[0] ?? next.defaultFolderId));
    } catch (e) {
      setListError((e as Error).message);
    }
  }, []);

  const loadFolder = React.useCallback(async (id: string) => {
    const req = ++requestRef.current;
    setError(null);
    try {
      const res = await fetch(`/api/fila/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res, "Não foi possível ler os vídeos dessa pasta. Tente de novo."));
      const next = (await res.json()) as FilaFolderResponse;
      if (req === requestRef.current) setData(next);
    } catch (e) {
      if (req === requestRef.current) setError((e as Error).message);
    }
  }, []);

  React.useEffect(() => {
    void loadList();
  }, [loadList]);

  React.useEffect(() => {
    if (!folderId || folderId.startsWith(AUTO_PREFIX)) return;
    setData(null);
    void loadFolder(folderId);
  }, [folderId, loadFolder]);

  const selectFolder = (id: string) => {
    saveFolder(id);
    setFolderId(id);
  };

  const toggle = async (video: FilaVideo) => {
    if (saving.has(video.id)) return;
    const pause = !video.pausedAt;
    setToggleError(null);
    setSaving((s) => new Set(s).add(video.id));
    setData((d) => (d ? withPaused(d, video.id, pause ? new Date().toISOString() : null) : d));
    try {
      const res = await fetch("/api/fila/videos", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [video.id], paused: pause }),
      });
      if (!res.ok) throw new Error(await readError(res, "Não foi possível salvar. Tente de novo."));
      const body = (await res.json()) as { pausedAt: string | null };
      setData((d) => (d ? withPaused(d, video.id, body.pausedAt) : d));
    } catch (e) {
      setData((d) => (d ? withPaused(d, video.id, video.pausedAt) : d));
      setToggleError((e as Error).message);
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(video.id);
        return next;
      });
    }
  };

  const videos = React.useMemo(() => (data ? orderFila(sortFilaVideos(data.videos), order) : []), [data, order]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Publicação"
        title="Fila"
        description="Os vídeos que estão na fila e os que saíram dela, um por um."
      />

      {listError ? (
        <Banner
          tone="danger"
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadList()}>
              Tentar de novo
            </Button>
          }
        >
          {listError}
        </Banner>
      ) : !list ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Carregando as filas">
          <Skeleton width="min(100%, 28rem)" height="36px" />
          <ListSkeleton />
        </div>
      ) : list.folders.length === 0 && list.autoQueues.length === 0 ? (
        <EmptyState
          icon={<ListX size={18} />}
          title="Nenhuma fila rodando"
          description="Crie uma distribuição no Postar: os vídeos ativos e os desativados dela aparecem aqui."
          action={
            <Button asChild size="sm">
              <Link href="/dashboard/postar">Ir para o Postar</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="max-w-md">
            <Select
              label="Fila"
              value={folderId ?? ""}
              onChange={(e) => selectFolder(e.target.value)}
              options={[
                ...list.autoQueues.map((q) => ({
                  value: AUTO_PREFIX + q.id,
                  label: `${q.folderName} · desde ${dayMonth(q.createdAt)}${q.paused ? " · pausada" : ""}`,
                })),
                ...list.folders.map((f) => ({
                  value: f.id,
                  label: `${f.name} · ${f.videoCount === 1 ? "1 vídeo" : `${fmtInt(f.videoCount)} vídeos`} · fila comum`,
                })),
              ]}
            />
          </div>

          {folderId?.startsWith(AUTO_PREFIX) ? (
            <AutoQueueView key={folderId} queueId={folderId.slice(AUTO_PREFIX.length)} onPreview={setPreview} />
          ) : error ? (
            <Banner
              tone="danger"
              action={
                <Button variant="secondary" size="sm" onClick={() => folderId && void loadFolder(folderId)}>
                  Tentar de novo
                </Button>
              }
            >
              {error}
            </Banner>
          ) : !data ? (
            <ListSkeleton />
          ) : videos.length === 0 ? (
            <EmptyState
              icon={<VideoOff size={18} />}
              title="Essa pasta não tem vídeos"
              description="Adicione vídeos pela Biblioteca ou pelas Inspirações."
            />
          ) : (
            <div className="flex flex-col gap-4">
              {!data.pauseAvailable && (
                <Banner tone="warning">
                  Para pausar vídeos falta aplicar o SQL{" "}
                  <span className="font-mono">supabase/fila_pausa_videos.sql</span> no Supabase.
                </Banner>
              )}
              {toggleError && (
                <Banner tone="danger" onClose={() => setToggleError(null)}>
                  {toggleError}
                </Banner>
              )}
              {videos.length > 1 && <OrderSelect value={order} onChange={setOrder} />}
              <PagedList key={`${folderId}:${order}`} items={videos}>
                {(v) => (
                  <FilaVideoRow
                    key={v.id}
                    video={v}
                    busy={saving.has(v.id)}
                    disabled={!data.pauseAvailable}
                    onToggle={toggle}
                    onPreview={setPreview}
                    onDelete={setDeleting}
                  />
                )}
              </PagedList>
            </div>
          )}
        </>
      )}

      <DeleteVideoDialog
        video={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          setData((d) => (d ? { ...d, videos: d.videos.filter((v) => v.id !== id) } : d));
          if (folderId) void loadFolder(folderId);
        }}
      />

      <Dialog
        open={!!preview}
        onClose={() => setPreview(null)}
        title="Vídeo"
        description={preview ? (captionLine(preview.caption) ?? "Sem legenda") : undefined}
        className="max-w-sm"
      >
        {preview?.publicUrl ? (
          <video
            key={preview.id}
            src={preview.publicUrl}
            controls
            autoPlay
            playsInline
            className="mx-auto max-h-[70vh] w-full rounded-lg bg-black"
          />
        ) : (
          <p className="text-sm text-ink-3">Esse vídeo não tem arquivo para mostrar.</p>
        )}
      </Dialog>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="Carregando os vídeos">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="glass-card flex items-center gap-4 px-4 py-3">
          <Skeleton width="48px" height="85px" radius="8px" className="shrink-0" />
          <Skeleton height="16px" width="40%" />
        </div>
      ))}
    </div>
  );
}
