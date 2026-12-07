import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SQL_FALTA = "Falta aplicar o SQL supabase/producao.sql no Supabase.";

function nomeValido(nome: unknown): string | null {
  const n = String(nome ?? "").trim().slice(0, 60);
  return n || null;
}

// POST — cria um modelo (só o nome; as pools enche por upload/texto depois).
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { nome?: unknown } | null;
  const nome = nomeValido(body?.nome);
  if (!nome) return NextResponse.json({ error: "Nome do modelo é obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("prod_modelos")
    .insert({ user_id: user.id, nome })
    .select("id")
    .single();
  if (error) {
    if (error.message.includes("relation") || error.message.includes("schema")) return NextResponse.json({ error: SQL_FALTA }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ id: data!.id });
}

// PATCH — renomear / ativar / inativar.
export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { id?: unknown; nome?: unknown; ativo?: unknown } | null;
  const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ error: "Modelo não informado." }, { status: 400 });

  const update: Record<string, unknown> = {};
  const nome = body?.nome === undefined ? null : nomeValido(body.nome);
  if (body?.nome !== undefined) {
    if (!nome) return NextResponse.json({ error: "Nome do modelo é obrigatório." }, { status: 400 });
    update.nome = nome;
  }
  if (typeof body?.ativo === "boolean") update.ativo = body.ativo;
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "Nada para atualizar." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("prod_modelos").update(update).eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE — apaga o modelo (pools caem por cascade).
export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Modelo não informado." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("prod_modelos").delete().eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
