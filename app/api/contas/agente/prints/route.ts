import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth } from "@/lib/contas/agente";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const auth = await requireAgentAuth(req);
  if (auth instanceof NextResponse) return auth;

  const printPath = req.headers.get("x-print-path");
  if (!printPath) {
    return NextResponse.json({ error: "X-Print-Path obrigatório" }, { status: 400 });
  }

  const contentType = req.headers.get("content-type") || "image/png";
  const body = await req.arrayBuffer();
  if (!body || body.byteLength === 0) {
    return NextResponse.json({ error: "CORPO_VAZIO" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.storage
    .from("contas-telas")
    .upload(printPath, Buffer.from(body), {
      contentType,
      upsert: true,
    });

  if (error) {
    return NextResponse.json({ error: "UPLOAD_FALHOU" }, { status: 500 });
  }

  const { data: urlData } = admin.storage
    .from("contas-telas")
    .getPublicUrl(printPath);

  return NextResponse.json({ ok: true, url: urlData?.publicUrl ?? null });
}
