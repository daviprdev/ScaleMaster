import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth } from "@/lib/contas/agente";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAgentAuth(req);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "ID_OBRIGATORIO" }, { status: 400 });
  }

  let body: { erro?: string };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const admin = getSupabaseAdmin();
  const { error } = await admin
    .from("contas_proxies")
    .update({ status: "queimado" })
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: "ERRO_INTERNO" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
