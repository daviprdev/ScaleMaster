import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin();

  const [midias, textos] = await Promise.all([
    admin.from("ads_midias").select("id, tipo, public_url, estado, job_id, criado_em").eq("user_id", user.id).order("criado_em", { ascending: false }),
    admin.from("ads_textos").select("id, tipo, texto, estado, job_id, criado_em").eq("user_id", user.id).order("criado_em", { ascending: false }),
  ]);

  if (midias.error) return NextResponse.json({ error: midias.error.message }, { status: 500 });
  if (textos.error) return NextResponse.json({ error: textos.error.message }, { status: 500 });

  const contagem = {
    perfil: { livre: 0, usada: 0 },
    story: { livre: 0, usada: 0 },
    bio: { livre: 0, usada: 0 },
    legenda: { livre: 0, usada: 0 },
  };

  for (const m of midias.data ?? []) {
    const t = m.tipo as "perfil" | "story";
    if (contagem[t]) contagem[t][m.estado as "livre" | "usada"]++;
  }
  for (const t of textos.data ?? []) {
    const tipo = t.tipo as "bio" | "legenda";
    if (contagem[tipo]) contagem[tipo][t.estado as "livre" | "usada"]++;
  }

  return NextResponse.json({
    midias: midias.data ?? [],
    textos: textos.data ?? [],
    contagem,
  });
}
