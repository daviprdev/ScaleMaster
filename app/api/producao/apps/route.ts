import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { limiteValido, validarLinkAdd } from "@/lib/producao/apps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface CorpoApp {
  id?: unknown;
  nome?: unknown;
  linkAdd?: unknown;
  perfilDestaque?: unknown;
  nomeDestaque?: unknown;
  igAppId?: unknown;
  modo?: unknown;
  limiteTesters?: unknown;
  ativo?: unknown;
}

type Campos = Record<string, unknown>;

/** Lê e valida os campos editáveis presentes no corpo. Campo ausente não entra no update. */
function campos(body: CorpoApp, exigirTodos: boolean): { campos: Campos } | { error: string } {
  const c: Campos = {};
  const tem = (k: keyof CorpoApp) => exigirTodos || body[k] !== undefined;
  if (tem("nome")) {
    const nome = String(body.nome ?? "").trim().slice(0, 60);
    if (!nome) return { error: "Nome do app é obrigatório." };
    c.nome = nome;
  }
  if (tem("linkAdd")) {
    const link = String(body.linkAdd ?? "").trim().slice(0, 300);
    const erro = validarLinkAdd(link);
    if (erro) return { error: erro };
    c.link_add = link;
  }
  if (tem("perfilDestaque")) c.perfil_destaque = String(body.perfilDestaque ?? "").trim().replace(/^@/, "").slice(0, 60) || null;
  if (tem("nomeDestaque")) c.nome_destaque = String(body.nomeDestaque ?? "").trim().slice(0, 60) || null;
  if (body.igAppId !== undefined) {
    const ig = String(body.igAppId ?? "").trim();
    if (ig && !/^\d{6,25}$/.test(ig)) return { error: "ID do app Meta: só dígitos." };
    c.ig_app_id = ig || null;
  }
  if (tem("modo")) {
    // decisão: modo é dado explícito; sem ele no POST, vale o default do banco ('dev').
    if (body.modo === undefined && exigirTodos) c.modo = "dev";
    else if (body.modo === "dev" || body.modo === "live") c.modo = body.modo;
    else return { error: "Modo do app: dev ou live." };
  }
  if (tem("limiteTesters")) {
    if (body.limiteTesters === undefined && exigirTodos) c.limite_testers = 25;
    else {
      const limite = limiteValido(body.limiteTesters);
      if (limite === null) return { error: "Limite de testers: número inteiro de 1 a 10000." };
      c.limite_testers = limite;
    }
  }
  return { campos: c };
}

// POST — cria um app Meta (nome, link permanente /add/<token>, destaque, modo e limite de testers).
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as CorpoApp;
  const lido = campos(body, true);
  if ("error" in lido) return NextResponse.json({ error: lido.error }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("prod_apps_meta")
    .insert({ user_id: user.id, ...lido.campos })
    .select("id")
    .single();
  if (error) {
    if (error.message.includes("relation") || error.message.includes("schema")) return NextResponse.json({ error: "Falta aplicar o SQL supabase/producao.sql no Supabase." }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ id: data!.id });
}

// PATCH — editar campos (só os enviados) ou ativar/inativar.
export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as CorpoApp | null;
  const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : null;
  if (!id || !body) return NextResponse.json({ error: "App não informado." }, { status: 400 });

  const lido = campos(body, false);
  if ("error" in lido) return NextResponse.json({ error: lido.error }, { status: 400 });
  const update: Campos = { ...lido.campos };
  if (typeof body.ativo === "boolean") update.ativo = body.ativo;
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
