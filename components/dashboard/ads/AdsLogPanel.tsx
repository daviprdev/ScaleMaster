"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Terminal, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

interface LogEntry {
  hora: string;
  perfil: string;
  username: string;
  etapa: string;
  status: string;
  detalhe: string;
}

export function AdsLogPanel() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchLog = useCallback(async () => {
    try {
      const res = await fetch("/api/ads/log");
      if (!res.ok) return;
      const data = (await res.json()) as LogEntry[];
      setEntries(data);
    } catch {
      // silêncio
    }
  }, []);

  useEffect(() => {
    fetchLog();
    intervalRef.current = setInterval(fetchLog, 5000);

    const onVis = () => {
      if (document.hidden) {
        if (intervalRef.current) clearInterval(intervalRef.current);
      } else {
        fetchLog();
        intervalRef.current = setInterval(fetchLog, 5000);
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchLog]);

  useEffect(() => {
    if (containerRef.current && !collapsed) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [entries, collapsed]);

  return (
    <div className="rounded-2xl border border-line bg-surface overflow-hidden">
      <button
        onClick={() => setCollapsed(!collapsed)}
        className="w-full flex items-center justify-between px-5 py-3 border-b border-line hover:bg-surface-hover transition-colors"
      >
        <div className="flex items-center gap-2">
          <Terminal size={16} className="text-ink-3" />
          <span className="text-sm font-semibold text-ink">Log ao vivo</span>
          <span className="text-xs text-ink-3">({entries.length})</span>
        </div>
        {collapsed ? <ChevronDown size={16} className="text-ink-3" /> : <ChevronUp size={16} className="text-ink-3" />}
      </button>
      {!collapsed && (
        <div ref={containerRef} className="max-h-64 overflow-y-auto font-mono text-xs">
          <table className="w-full">
            <thead className="sticky top-0 bg-[var(--surface-raised)]">
              <tr className="text-ink-3 text-left">
                <th className="px-3 py-2 font-medium">Hora</th>
                <th className="px-3 py-2 font-medium">Perfil</th>
                <th className="px-3 py-2 font-medium">@</th>
                <th className="px-3 py-2 font-medium">Etapa</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Detalhe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/50">
              {entries.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-ink-3">Aguardando eventos...</td>
                </tr>
              )}
              {entries.map((e, i) => (
                <tr key={i} className="text-ink-2 hover:bg-surface-hover/50">
                  <td className="px-3 py-1.5 text-ink-3 whitespace-nowrap">{e.hora}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">{e.perfil}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">{e.username || "—"}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">{e.etapa}</td>
                  <td className={cn(
                    "px-3 py-1.5 whitespace-nowrap font-medium",
                    e.status === "ok" ? "text-[var(--success)]" :
                    e.status === "erro" ? "text-[var(--danger)]" :
                    "text-ink-3"
                  )}>
                    {e.status}
                  </td>
                  <td className="px-3 py-1.5 max-w-xs truncate">{e.detalhe}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
