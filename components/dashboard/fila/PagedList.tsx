"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { IconButton } from "@/components/ui";
import { fmtInt } from "@/components/dashboard/queue-insights/format";

const PAGE_SIZE = 25;

/**
 * Lista da aba Fila em páginas: a pasta tem centenas de vídeos, e descer todos
 * no celular é longo demais. Trocar `key` volta para a primeira página.
 */
export function PagedList<T>({ items, children }: { items: T[]; children: (item: T) => React.ReactNode }) {
  const [wanted, setWanted] = React.useState(0);
  const topRef = React.useRef<HTMLDivElement>(null);

  const last = Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1);
  // A lista encolhe quando um vídeo sai dela.
  const page = Math.min(wanted, last);
  const start = page * PAGE_SIZE;
  const shown = items.slice(start, start + PAGE_SIZE);

  const go = (to: number) => {
    setWanted(to);
    topRef.current?.scrollIntoView({ block: "start" });
  };
  const pager = (
    <nav aria-label="Páginas da lista" className="flex items-center justify-between gap-2">
      <div className="flex gap-1">
        <IconButton icon={<ChevronsLeft size={18} />} aria-label="Primeira página" disabled={page === 0} onClick={() => go(0)} className="border-line" />
        <IconButton icon={<ChevronLeft size={18} />} aria-label="Página anterior" disabled={page === 0} onClick={() => go(page - 1)} className="border-line" />
      </div>
      <p className="text-center font-mono text-xs tabular-nums text-ink-2">
        {fmtInt(start + 1)}–{fmtInt(start + shown.length)} de {fmtInt(items.length)}
      </p>
      <div className="flex gap-1">
        <IconButton icon={<ChevronRight size={18} />} aria-label="Próxima página" disabled={page === last} onClick={() => go(page + 1)} className="border-line" />
        <IconButton icon={<ChevronsRight size={18} />} aria-label="Última página" disabled={page === last} onClick={() => go(last)} className="border-line" />
      </div>
    </nav>
  );

  return (
    <div ref={topRef} className="flex scroll-mt-2 flex-col gap-3">
      {last > 0 && pager}
      <ul className="flex flex-col gap-2">{shown.map(children)}</ul>
      {last > 0 && pager}
    </div>
  );
}
