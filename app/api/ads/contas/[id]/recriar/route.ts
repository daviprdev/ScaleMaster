import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin();

  const { data: perfil } = await admin
    .from("ads_perfis")
    .select("id, job_id, lote_id, status")
    .eq("id", id)
    .maybeSingle();

  if (!perfil) return NextResponse.json({ error: "Perfil não encontrado" }, { status: 404 });
  if (!["caiu", "bloqueada", "caida"].includes(perfil.status)) {
    return NextResponse.json({ error: "Só perfis caídos/bloqueados podem ser recriados" }, { status: 400 });
  }

  const { data: lote } = await admin
    .from("ads_lotes")
    .select("id, portal_link, link_saas, link_sticker, legenda_sticker, nome_destaque, bio, user_id")
    .eq("id", perfil.lote_id)
    .single();

  if (!lote || lote.user_id !== user.id) {
    return NextResponse.json({ error: "Lote não encontrado" }, { status: 404 });
  }

  const { data: oldJob } = await admin
    .from("emulator_jobs")
    .select("agent_id")
    .eq("id", perfil.job_id)
    .single();

  const { data: newJob, error: jobErr } = await admin
    .from("emulator_jobs")
    .insert({
      user_id: user.id,
      agent_id: oldJob?.agent_id ?? null,
      kind: "vps-conta",
      label: "vps-recriar",
      template_index: 0,
      input_enc: encrypt(JSON.stringify({
        portalLink: lote.portal_link,
        linkSaas: lote.link_saas,
        linkSticker: lote.link_sticker,
        legendaSticker: lote.legenda_sticker,
        nomeDestaque: lote.nome_destaque,
        bio: lote.bio,
      })),
      steps: [],
      status: "queued",
    })
    .select("id")
    .single();

  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 });

  const { error: perfilErr } = await admin
    .from("ads_perfis")
    .insert({
      job_id: newJob!.id,
      lote_id: lote.id,
    });

  if (perfilErr) return NextResponse.json({ error: perfilErr.message }, { status: 500 });

  return NextResponse.json({ ok: true, newJobId: newJob!.id });
}
