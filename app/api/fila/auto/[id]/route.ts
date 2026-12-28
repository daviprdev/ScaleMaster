import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { dropPendingPosts, runAutoCampaign } from "@/lib/fila/auto-run";
import { loadAutoQueue } from "@/lib/fila/load";
import { UUID_RE } from "@/lib/queue-insights/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = { error: "Fila não encontrada. Atualize a página." };

async function requireUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/** GET /api/fila/auto/[id] — a fila automática com os vídeos ativos e os desativados. Só lê. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  try {
    const queue = await loadAutoQueue(getSupabaseAdmin(), userId, id);
    return queue ? NextResponse.json(queue) : NextResponse.json(NOT_FOUND, { status: 404 });
  } catch (e) {
    console.error(`[fila] fila automática ${id.slice(0, 8)}: ${(e as Error).message}`);
    return NextResponse.json({ error: "Não foi possível ler essa fila. Tente de novo." }, { status: 500 });
  }
}

/**
 * PATCH /api/fila/auto/[id] — `{ video_id, active }` tira o vídeo desta fila ou o devolve.
 * Roda a fila na hora e responde com ela atualizada.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if (!UUID_RE.test(id)) return NextResponse.json(NOT_FOUND, { status: 404 });

  const body = (await req.json().catch(() => null)) as
    | { video_id?: unknown; active?: unknown }
    | null;
  const admin = getSupabaseAdmin();

  try {
    const current = await loadAutoQueue(admin, userId, id);
    if (!current) return NextResponse.json(NOT_FOUND, { status: 404 });

    const video = current.videos.find((v) => v.id === body?.video_id);
    if (!video || typeof body?.active !== "boolean") {
      return NextResponse.json({ error: "Vídeo inválido." }, { status: 400 });
    }
    const { error } = await admin
      .from("fila_videos")
      .update(
        body.active
          ? { paused_at: null, cut_at: null, cut_avg: null, cut_posts: null }
          : { paused_at: new Date().toISOString() },
      )
      .eq("campaign_id", id)
      .eq("video_id", video.id);
    if (error) throw new Error(error.message);
    if (body.active) {
      // Pausa antiga, que vale para todas as filas: ligar aqui também a solta.
      const { error: pauseErr } = await admin
        .from("videos_library")
        .update({ queue_paused_at: null })
        .eq("id", video.id)
        .eq("user_id", userId)
        .not("queue_paused_at", "is", null);
      if (pauseErr) throw new Error(pauseErr.message);
    } else {
      await dropPendingPosts(admin, id, video.id);
    }

    // Fila pausada não roda; se a rodada falhar, o cron faz em até 2 min.
    await runAutoCampaign(admin, id).catch((e: Error) =>
      console.error(`[fila] rodada da fila ${id.slice(0, 8)}: ${e.message}`));
    const queue = await loadAutoQueue(admin, userId, id);
    return queue ? NextResponse.json(queue) : NextResponse.json(NOT_FOUND, { status: 404 });
  } catch (e) {
    console.error(`[fila] edição da fila ${id.slice(0, 8)}: ${(e as Error).message}`);
    return NextResponse.json({ error: "Não foi possível salvar. Tente de novo." }, { status: 500 });
  }
}
