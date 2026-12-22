import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth, submitHumanResponse } from "@/lib/contas/agente";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAgentAuth(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;

  let body: { tipo: string; valor: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.tipo || !body.valor) {
    return NextResponse.json({ error: "Campos obrigatórios: tipo, valor" }, { status: 400 });
  }

  return submitHumanResponse(id, body);
}
