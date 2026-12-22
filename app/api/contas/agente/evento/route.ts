import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth } from "@/lib/contas/agente";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const auth = await requireAgentAuth(req);
  if (auth instanceof NextResponse) return auth;

  let body: { conta_id: string; passo: string; ms?: number; print_url?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "CORPO_INVALIDO" }, { status: 400 });
  }

  if (!body.conta_id || !body.passo) {
    return NextResponse.json({ error: "CAMPOS_OBRIGATORIOS" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { error } = await admin.from("contas_eventos").insert({
    conta_id: body.conta_id,
    passo: body.passo,
    ms: body.ms ?? null,
    print_url: body.print_url ?? null,
  });

  if (error) {
    return NextResponse.json({ error: "ERRO_INTERNO" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
