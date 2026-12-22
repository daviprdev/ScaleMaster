import { NextRequest, NextResponse } from "next/server";
import { requireAgentAuth, submitResult } from "@/lib/contas/agente";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAgentAuth(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;

  let body: { status: "done" | "falha" | "aguardando_humano"; erro?: string; dados?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.status || !["done", "falha", "aguardando_humano"].includes(body.status)) {
    return NextResponse.json({ error: "status deve ser done, falha ou aguardando_humano" }, { status: 400 });
  }

  return submitResult(id, body);
}
