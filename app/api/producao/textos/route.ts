import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f-]{36}$/i;

/**
 * POST — texto numa pool de texto do modelo (bio, legenda de sticker ou de
 * destaque). Uma linha por chamada; a pool guarda todas.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { modeloId?: unknown; pool?: unknown; texto?: unknown } | null;
  const modeloId = typeof body?.modeloId === "string" && UUID_RE.test(body.modeloId) ? body.modeloId : null;
  const pool = typeof body?.pool === "string" ? body.pool : "";
  const texto = String(body?.texto ?? "").trim();
  if (!modeloId) return NextResponse.json({ error: "Modelo não informado." }, { status: 400 });
  if (!pool || !["bio", "legenda_sticker", "legenda_destaque"].includes(pool)) {
    return NextResponse.json({ error: "Pool deve ser bio, legenda_sticker ou legenda_destaque." }, { status: 400 });
  }
  if (!texto) return NextResponse.json({ error: "Texto vazio." }, { status: 400 });
  const limite = pool === "bio" ? 150 : pool === "legenda_sticker" ? 100 : 40;
  if (texto.length > limite) return NextResponse.json({ error: `Texto passa de ${limite} caracteres.` }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: modelo } = await admin.from("prod_modelos").select("id").eq("id", modeloId).eq("user_id", user.id).maybeSingle();
  if (!modelo) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });

  const { error } = await admin.from("prod_modelo_midias").insert({
    user_id: user.id,
    modelo_id: modeloId,
    pool,
    texto,
    estado: "livre",
  });
  if (error) {
    if (error.message.includes("relation") || error.message.includes("schema")) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/producao.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
