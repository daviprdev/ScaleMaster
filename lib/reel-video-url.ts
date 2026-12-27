/**
 * lib/reel-video-url.ts — URL de vídeo FRESCA de um Reel pelo shortcode.
 *
 * As URLs do CDN do Instagram são assinadas e expiram em horas; renovar/refetch
 * na aba Inspirações passa por aqui (HikerAPI, 1 requisição por reel).
 *
 * Erros mantêm o padrão "HTTP <status>" na mensagem — as rotas mapeiam
 * 404/403/402 para respostas amigáveis.
 */

import { hikerConfigured, hikerMediaByCode } from "@/lib/hikerapi-client";

export function reelSourceConfigured(): boolean {
  return hikerConfigured();
}

/** URL nova do vídeo, ou null se o post existe mas não tem vídeo. */
export async function fetchFreshVideoUrl(shortCode: string): Promise<string | null> {
  const media = await hikerMediaByCode(shortCode);
  return media.video_url ?? null;
}
