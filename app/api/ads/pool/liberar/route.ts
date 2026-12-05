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

  const tabela = body.tabela as string;
  if (!["ads_midias", "ads_textos"].includes(tabela)) {
    return NextResponse.json({ error: "tabela inválida" }, { status: 400 });
  }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id: unknown) => typeof id === "string") : [];
  const liberarTudo = body.liberarTudo === true;

  const admin = getSupabaseAdmin();

  if (liberarTudo) {
    const { error } = await admin
      .from(tabela)
      .update({ estado: "livre", job_id: null })
      .eq("user_id", user.id)
      .eq("estado", "usada");

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, liberados: "todos" });
  }

  if (!ids.length) {
    return NextResponse.json({ error: "ids ou liberarTudo obrigatório" }, { status: 400 });
  }

  const { error, count } = await admin
    .from(tabela)
    .update({ estado: "livre", job_id: null })
    .eq("user_id", user.id)
    .eq("estado", "usada")
    .in("id", ids);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, liberados: count ?? ids.length });
}
