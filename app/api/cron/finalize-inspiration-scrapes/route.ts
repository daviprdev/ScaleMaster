/**
 * /api/cron/finalize-inspiration-scrapes
 *
 * Termina as buscas de Inspirações que a página deixou para trás (usuário saiu,
 * fechou a aba, ou a página desistiu de esperar um perfil grande). Usa o mesmo
 * advanceSearch do polling da página — o claim atômico impede avanço duplo.
 *
 * Cada advanceSearch lê UMA página de reels. Aqui elas são lidas em sequência até
 * acabar o tempo da execução, em rodízio entre as buscas: com uma página por
 * execução, um perfil de 1.000 reels levava mais de 2 horas.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireCronAuth } from "@/lib/cron-auth";
import { advanceSearch } from "@/lib/inspiration-scrape";

export const runtime = "nodejs";
export const maxDuration = 120;

const RUN_BUDGET_MS = 100_000;

export async function GET(request: NextRequest) {
  const cronAuth = requireCronAuth(request);
  if (!cronAuth.ok) return cronAuth.response;

  const admin = getSupabaseAdmin();
  const { data, error } = await (admin as any)
    .from("inspiration_scrape_searches")
    .select("id, username")
    .eq("status", "running")
    .order("updated_at", { ascending: true })
    .limit(20);

  if (error) {
    console.error("[cron/finalize-inspiration-scrapes]", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const startedAt = Date.now();
  const summary = { checked: 0, pages: 0, done: 0, running: 0, error: 0 };

  let queue = (data ?? []) as { id: string; username: string }[];
  const seen = new Set<string>();

  while (queue.length > 0 && Date.now() - startedAt < RUN_BUDGET_MS) {
    const next: typeof queue = [];
    for (const s of queue) {
      if (Date.now() - startedAt >= RUN_BUDGET_MS) break;
      seen.add(s.id);
      const result = await advanceSearch(admin, s.id);
      // Sem `progressed` (Apify rodando, erro temporário, outro processo com a
      // busca) não adianta insistir agora: fica para a próxima execução.
      if (result.status === "running" && result.progressed) {
        summary.pages++;
        next.push(s);
        continue;
      }
      summary[result.status]++;
      if (result.status === "done") {
        console.log(`[cron/finalize-inspiration-scrapes] @${s.username}: ${result.reels.length} reels salvos`);
      }
    }
    queue = next;
  }
  summary.checked = seen.size;

  return NextResponse.json(summary);
}
