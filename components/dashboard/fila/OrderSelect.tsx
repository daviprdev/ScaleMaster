"use client";

import { Select } from "@/components/ui";
import type { FilaOrder } from "@/lib/fila/stats";

const OPTIONS: { value: FilaOrder; label: string }[] = [
  { value: "avg-desc", label: "Maior média/post" },
  { value: "avg-asc", label: "Menor média/post" },
  { value: "views-desc", label: "Mais views" },
  { value: "views-asc", label: "Menos views" },
  { value: "posts-desc", label: "Mais posts" },
  { value: "posts-asc", label: "Menos posts" },
];

/** Ordem da lista da aba Fila. */
export function OrderSelect({ value, onChange }: { value: FilaOrder; onChange: (order: FilaOrder) => void }) {
  return (
    <div className="w-full sm:w-60">
      <Select
        label="Ordenar por"
        value={value}
        onChange={(e) => onChange(e.target.value as FilaOrder)}
        options={OPTIONS}
      />
    </div>
  );
}
