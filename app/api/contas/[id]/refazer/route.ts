import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH" }, { status: 401 });

  const admin = getSupabaseAdmin();

  // verificar se a conta pertence ao usuário e está em falha
  const { data: conta } = await admin
    .from("contas")
    .select("id, status, lote_id, user_id")
    .eq("id", id)
    .single();

  if (!conta || conta.user_id !== user.id) {
    return NextResponse.json({ error: "NAO_ENCONTRADO" }, { status: 404 });
  }

  if (conta.status !== "falha") {
    return NextResponse.json({ error: "CONTA_NAO_EM_FALHA" }, { status: 409 });
  }

  // resetar status para pendente e criar novo comando de cadastrar
  await admin
    .from("contas")
    .update({ status: "pendente", erro: null, atualizado_em: new Date().toISOString() })
    .eq("id", id);

  await admin.from("contas_comandos").insert({
    conta_id: id,
    kind: "cadastrar",
    payload: {},
    status: "pendente",
    tentativas: 0,
  });

  return NextResponse.json({ ok: true });
}
