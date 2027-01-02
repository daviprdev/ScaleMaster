"use client";

import * as React from "react";
import { Banner, ConfirmDialog } from "@/components/ui";
import type { FilaVideo } from "@/lib/fila/types";
import { captionLine } from "./FilaVideoRow";

/** Confirma e exclui o vídeo da fila e da Biblioteca. `video` nulo = fechado. */
export function DeleteVideoDialog({
  video,
  onClose,
  onDeleted,
}: {
  video: FilaVideo | null;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!video || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/fila/videos", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: video.id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Não foi possível excluir. Tente de novo.");
      }
      onDeleted(video.id);
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ConfirmDialog
      open={!!video}
      onClose={close}
      preventClose={deleting}
      title="Excluir o vídeo?"
      description={video ? (captionLine(video.caption) ?? "Sem legenda") : undefined}
      confirmLabel="Excluir vídeo"
      onConfirm={() => void confirm()}
      loading={deleting}
    >
      <p className="text-sm text-ink-2">
        Ele sai da Biblioteca e de todas as filas, e os posts agendados com ele são apagados. O que já foi postado
        continua no Instagram. Não dá para desfazer.
      </p>
      {error && <Banner tone="danger">{error}</Banner>}
    </ConfirmDialog>
  );
}
