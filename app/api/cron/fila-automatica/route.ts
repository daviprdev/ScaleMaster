/**
 * /api/cron/fila-automatica — a cada 2 min, roda cada fila automática ativa do
 * Postar (lib/fila/auto-run): descarta vídeos abaixo da métrica obrigatória, põe
 * na fila as contas novas da pasta e agenda o próximo post de cada conta.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireCronAuth } from "@/lib/cron-auth";
import { AUTO_SQL_FILE, runAutoCampaign } from "@/lib/fila/auto-run";
import { isMissingSchemaError } from "@/lib/queue-insights/load";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const cronAuth = requireCronAuth(req);
  if (!cronAuth.ok) return cronAuth.response;

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("distribute_campaigns")
    .select("id")
    .eq("status", "active")
    .not("min_views", "is", null)
    .order("created_at", { ascending: true });
  if (error) {
    const missing = isMissingSchemaError(error);
    console.error(`[fila-automatica] ${missing ? `falta aplicar ${AUTO_SQL_FILE}` : error.message}`);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const total = { queues: 0, created: 0, cut: 0, returned: 0, new_accounts: 0, new_videos: 0, failed: 0 };
  for (const { id } of (data ?? []) as { id: string }[]) {
    // Uma fila com erro não para as outras.
    try {
      const r = await runAutoCampaign(admin, id);
      total.queues++;
      total.created += r.created;
      total.cut += r.cut;
      total.returned += r.returned;
      total.new_accounts += r.newAccounts;
      total.new_videos += r.newVideos;
    } catch (e) {
      total.failed++;
      console.error(`[fila-automatica] fila ${id.slice(0, 8)} falhou: ${(e as Error).message}`);
    }
  }
  console.log("[fila-automatica]", total);
  return NextResponse.json(total, { status: total.failed ? 500 : 200 });
}
