import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { validateAndCreateLote } from "@/lib/contas/agente";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const { data: lotes } = await admin
    .from("contas_lotes")
    .select("*")
    .eq("user_id", user.id)
    .order("criado_em", { ascending: false })
    .limit(50);

  if (!lotes || lotes.length === 0) {
    return NextResponse.json({ lotes: [] });
  }

  const loteIds = lotes.map((l: any) => l.id);
  const { data: contas } = await admin
    .from("contas")
    .select("id, lote_id, status, etapa, usuario, nome, erro, proxy_id, criado_em, atualizado_em")
    .in("lote_id", loteIds);

  const porLote = new Map<string, any[]>();
  for (const c of contas ?? []) {
    const arr = porLote.get(c.lote_id) ?? [];
    arr.push(c);
    porLote.set(c.lote_id, arr);
  }

  return NextResponse.json({
    lotes: lotes.map((l: any) => ({ ...l, contas: porLote.get(l.id) ?? [] })),
  });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: { app_id?: string; modelo_id?: string; quantidade?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.app_id || !body.modelo_id || !body.quantidade) {
    return NextResponse.json({ error: "Campos obrigatórios: app_id, modelo_id, quantidade" }, { status: 400 });
  }

  const result = await validateAndCreateLote({
    app_id: body.app_id,
    modelo_id: body.modelo_id,
    quantidade: body.quantidade,
    user_id: user.id,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error, field: result.field }, { status: 422 });
  }

  return NextResponse.json({ lote_id: result.lote_id }, { status: 201 });
}
