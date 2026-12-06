import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("ads_modelos")
    .select("id, nome, ativo, criado_em")
    .eq("user_id", user.id)
    .order("criado_em", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const modeloIds = (data ?? []).map((m: { id: string }) => m.id);

  let poolCounts: Record<string, { perfil: number; story: number; bio: number; legenda: number }> = {};
  if (modeloIds.length > 0) {
    const [midias, textos] = await Promise.all([
      admin.from("ads_midias").select("modelo_id, tipo").in("modelo_id", modeloIds),
      admin.from("ads_textos").select("modelo_id, tipo").in("modelo_id", modeloIds),
    ]);
    for (const m of midias.data ?? []) {
      const mid = m.modelo_id as string;
      if (!poolCounts[mid]) poolCounts[mid] = { perfil: 0, story: 0, bio: 0, legenda: 0 };
      if (m.tipo === "perfil") poolCounts[mid].perfil++;
      else if (m.tipo === "story") poolCounts[mid].story++;
    }
    for (const t of textos.data ?? []) {
      const mid = t.modelo_id as string;
      if (!poolCounts[mid]) poolCounts[mid] = { perfil: 0, story: 0, bio: 0, legenda: 0 };
      if (t.tipo === "bio") poolCounts[mid].bio++;
      else if (t.tipo === "legenda") poolCounts[mid].legenda++;
    }
  }

  const modelos = (data ?? []).map((m: { id: string; nome: string; ativo: boolean; criado_em: string }) => ({
    id: m.id,
    nome: m.nome,
    ativo: m.ativo,
    criadoEm: m.criado_em,
    pool: poolCounts[m.id] ?? { perfil: 0, story: 0, bio: 0, legenda: 0 },
  }));

  return NextResponse.json({ modelos });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const nome = typeof body.nome === "string" ? body.nome.trim() : "";
  if (!nome) return NextResponse.json({ error: "Nome obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("ads_modelos")
    .insert({ user_id: user.id, nome })
    .select("id, nome, ativo, criado_em")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    modelo: { id: data.id, nome: data.nome, ativo: data.ativo, criadoEm: data.criado_em, pool: { perfil: 0, story: 0, bio: 0, legenda: 0 } },
  });
}

export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("ads_modelos").delete().eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
