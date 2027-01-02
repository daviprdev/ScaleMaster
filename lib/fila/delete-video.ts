/**
 * Excluir um vídeo pela aba Fila: sai da Biblioteca, de todas as filas e do
 * Storage, com os posts agendados dele. Os já publicados ficam no histórico
 * (video_id vira nulo) e no Instagram.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { runAutoCampaign } from "./auto-run";

const BUCKET = "videos-library";

/** publishing = a Meta está lendo o arquivo agora: apagar faria esse post falhar. */
export type DeleteVideoResult = "deleted" | "not_found" | "publishing";

interface PendingPost {
  campaign_id: string | null;
}

export async function deleteQueueVideo(admin: SupabaseClient, userId: string, videoId: string): Promise<DeleteVideoResult> {
  const { data: video, error: videoErr } = await admin
    .from("videos_library")
    .select("id, public_url, storage_path")
    .eq("id", videoId)
    .eq("user_id", userId)
    .maybeSingle<{ id: string; public_url: string | null; storage_path: string | null }>();
  if (videoErr) throw new Error(`vídeo: ${videoErr.message}`);
  if (!video) return "not_found";

  const { data: open, error: openErr } = await admin
    .from("scheduled_posts")
    .select("id, status, creation_id")
    .eq("user_id", userId)
    .eq("video_id", videoId)
    .in("status", ["pending", "publishing"]);
  if (openErr) throw new Error(`posts do vídeo: ${openErr.message}`);
  const posts = (open ?? []) as { id: string; status: string; creation_id: string | null }[];
  if (posts.some((p) => p.status === "publishing" || p.creation_id)) return "publishing";

  // O registro sai primeiro: daqui em diante nenhuma fila agenda o vídeo de novo.
  const { error: deleteErr } = await admin.from("videos_library").delete().eq("id", videoId).eq("user_id", userId);
  if (deleteErr) throw new Error(`excluir vídeo: ${deleteErr.message}`);

  // Apagar, e não cancelar: o cancelado ainda contaria no relógio da conta na fila.
  const campaigns = new Set<string>();
  const dropPosts = async (column: "id" | "video_url", values: string[]) => {
    if (!values.length) return;
    const { data, error } = await admin
      .from("scheduled_posts")
      .delete()
      .eq("user_id", userId)
      .in(column, values)
      .eq("status", "pending")
      .is("creation_id", null)
      .select("campaign_id");
    if (error) throw new Error(`posts agendados: ${error.message}`);
    for (const p of (data ?? []) as PendingPost[]) if (p.campaign_id) campaigns.add(p.campaign_id);
  };
  for (let i = 0; i < posts.length; i += 150) await dropPosts("id", posts.slice(i, i + 150).map((p) => p.id));
  // Agendado entre a leitura e a exclusão: já perdeu o video_id, sobra o link.
  if (video.public_url) await dropPosts("video_url", [video.public_url]);

  await removeFile(admin, video.storage_path);

  // A conta que ficou sem post recebe outro na hora; se falhar, o cron faz em até 2 min.
  for (const id of campaigns) {
    await runAutoCampaign(admin, id).catch((e: Error) =>
      console.error(`[fila] rodada da fila ${id.slice(0, 8)}: ${e.message}`));
  }
  return "deleted";
}

/** Falha aqui só deixa um arquivo órfão, que a limpeza do admin trata. */
async function removeFile(admin: SupabaseClient, path: string | null): Promise<void> {
  // "direct/" = link externo, sem arquivo no Storage.
  if (!path || path.startsWith("direct/")) return;
  const { count, error } = await admin
    .from("videos_library")
    .select("id", { count: "exact", head: true })
    .eq("storage_path", path);
  // Outro registro usa o mesmo arquivo, ou não deu para saber: fica.
  if (error || count !== 0) return;
  const { error: fileErr } = await admin.storage.from(BUCKET).remove([path]);
  if (fileErr) console.error(`[fila] arquivo ficou órfão no Storage: ${fileErr.message}`);
}
