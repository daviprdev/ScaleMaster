import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LINK_RE = /^https:\/\/[^\s]+\/add\/[A-Za-z0-9_-]{8,120}$/;

function campos(body: { nome?: unknown; linkAdd?: unknown; perfilDestaque?: unknown; nomeDestaque?: unknown; ativo?: unknown }) {
  const nome = String(body.nome ?? "").trim().slice(0, 60);
  const linkAdd = String(body.linkAdd ?? "").trim().slice(0, 300);
  const perfilDestaque = String(body.perfilDestaque ?? "").trim().replace(/^@/, "").slice(0, 60) || null;
  const nomeDestaque = String(body.nomeDestaque ?? "").trim().slice(0, 60) || null;
  return { nome, linkAdd, perfilDestaque, nomeDestaque };
}

// POST — cria um app Meta (nome, link /add/<token>, perfil e nome do destaque).
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Parameters<typeof campos>[0];
  const c = campos(body);
  if (!c.nome) return NextResponse.json({ error: "Nome do app é obrigatório." }, { status: 400 });
  if (!LINK_RE.test(c.linkAdd)) return NextResponse.json({ error: "Link no formato https://…/add/<token>." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("prod_apps_meta")
    .insert({ user_id: user.id, ...c })
    .select("id")
    .single();
  if (error) {
    if (error.message.includes("relation") || error.message.includes("schema")) return NextResponse.json({ error: "Falta aplicar o SQL supabase/producao.sql no Supabase." }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ id: data!.id });
}

// PATCH — editar campos ou ativar/inativar.
export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as (Parameters<typeof campos>[0] & { id?: unknown }) | null;
  const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ error: "App não informado." }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (body?.nome !== undefined || body?.linkAdd !== undefined || body?.perfilDestaque !== undefined || body?.nomeDestaque !== undefined) {
    const c = campos(body as Parameters<typeof campos>[0]);
    if (!c.nome) return NextResponse.json({ error: "Nome do app é obrigatório." }, { status: 400 });
    if (!LINK_RE.test(c.linkAdd)) return NextResponse.json({ error: "Link no formato https://…/add/<token>." }, { status: 400 });
    Object.assign(update, c);
  }
  if (typeof body?.ativo === "boolean") update.ativo = body.ativo;
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "Nada para atualizar." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("prod_apps_meta").update(update).eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE — apaga o app.
export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "App não informado." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("prod_apps_meta").delete().eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
