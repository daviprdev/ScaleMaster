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
    .from("ads_apps_meta")
    .select("id, nome, link_add, perfil_destaque, nome_destaque, ativo, criado_em")
    .eq("user_id", user.id)
    .order("criado_em", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const apps = (data ?? []).map((a: { id: string; nome: string; link_add: string; perfil_destaque: string | null; nome_destaque: string | null; ativo: boolean; criado_em: string }) => ({
    id: a.id,
    nome: a.nome,
    linkAdd: a.link_add,
    perfilDestaque: a.perfil_destaque,
    nomeDestaque: a.nome_destaque,
    ativo: a.ativo,
    criadoEm: a.criado_em,
  }));

  return NextResponse.json({ apps });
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
  const linkAdd = typeof body.linkAdd === "string" ? body.linkAdd.trim() : "";
  const perfilDestaque = typeof body.perfilDestaque === "string" ? body.perfilDestaque.trim() || null : null;
  const nomeDestaque = typeof body.nomeDestaque === "string" ? body.nomeDestaque.trim() || null : null;

  if (!nome) return NextResponse.json({ error: "Nome obrigatório." }, { status: 400 });
  if (!linkAdd) return NextResponse.json({ error: "Link /add obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("ads_apps_meta")
    .insert({ user_id: user.id, nome, link_add: linkAdd, perfil_destaque: perfilDestaque, nome_destaque: nomeDestaque })
    .select("id, nome, link_add, perfil_destaque, nome_destaque, ativo, criado_em")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    app: {
      id: data.id,
      nome: data.nome,
      linkAdd: data.link_add,
      perfilDestaque: data.perfil_destaque,
      nomeDestaque: data.nome_destaque,
      ativo: data.ativo,
      criadoEm: data.criado_em,
    },
  });
}

export async function PUT(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "ID obrigatório." }, { status: 400 });

  const updates: Record<string, unknown> = {};
  if (typeof body.nome === "string") updates.nome = body.nome.trim();
  if (typeof body.linkAdd === "string") updates.link_add = body.linkAdd.trim();
  if (typeof body.perfilDestaque === "string") updates.perfil_destaque = body.perfilDestaque.trim() || null;
  if (typeof body.nomeDestaque === "string") updates.nome_destaque = body.nomeDestaque.trim() || null;
  if (typeof body.ativo === "boolean") updates.ativo = body.ativo;

  if (Object.keys(updates).length === 0) return NextResponse.json({ error: "Nenhuma alteração." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("ads_apps_meta").update(updates).eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID obrigatório." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("ads_apps_meta").delete().eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
