import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Corpo inválido" }, { status: 400 });
  }

  const tipo = body.tipo as string;
  if (!tipo || !["bio", "legenda"].includes(tipo)) {
    return NextResponse.json({ error: "tipo deve ser 'bio' ou 'legenda'" }, { status: 400 });
  }

  const textos = Array.isArray(body.textos) ? body.textos.filter((t: unknown) => typeof t === "string" && t.trim()) : [];
  if (!textos.length) {
    return NextResponse.json({ error: "Nenhum texto fornecido" }, { status: 400 });
  }
  if (textos.length > 100) {
    return NextResponse.json({ error: "Máximo 100 textos por envio" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();

  const inserts = textos.map((t: string) => ({
    user_id: user.id,
    tipo,
    texto: t.trim(),
    estado: "livre",
  }));

  const { data, error } = await admin
    .from("ads_textos")
    .insert(inserts)
    .select("id, texto");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ inseridos: data?.length ?? 0, textos: data });
}

export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { error } = await admin
    .from("ads_textos")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
