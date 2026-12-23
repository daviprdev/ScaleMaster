import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth, submitHumanResponse } from "@/lib/contas/agente";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAgentAuth(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;

  let body: { resposta?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.resposta) {
    return NextResponse.json({ error: "Campo obrigatório: resposta" }, { status: 400 });
  }

  return submitHumanResponse(id, { resposta: body.resposta });
}
