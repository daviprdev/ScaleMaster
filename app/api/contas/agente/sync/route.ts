import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth, processSync, type SyncPayload } from "@/lib/contas/agente";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireAgentAuth(req);
  if (!auth.ok) return auth.response;

  let body: SyncPayload;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.agente_id || !body.versao || typeof body.slots !== "number") {
    return NextResponse.json({ error: "Campos obrigatórios: agente_id, versao, slots" }, { status: 400 });
  }

  if (body.agente_id !== auth.agente.id) {
    return NextResponse.json({ error: "agente_id não confere" }, { status: 403 });
  }

  const result = await processSync(auth.agente, body);
  return NextResponse.json(result);
}
