import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "edge";
export const dynamic = "force-dynamic";

interface LogEntry {
  hora: string;
  perfil: string;
  username: string;
  etapa: string;
  status: string;
  detalhe: string;
}

const buffer: LogEntry[] = [];
const MAX_BUFFER = 200;

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "Não autenticado" }, { status: 401 });
  }

  return Response.json(buffer);
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return new Response("Token ausente", { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response("Corpo inválido", { status: 400 });
  }

  const entry: LogEntry = {
    hora: typeof body.hora === "string" ? body.hora : new Date().toISOString().slice(11, 23),
    perfil: typeof body.perfil === "string" ? body.perfil : "",
    username: typeof body.username === "string" ? body.username : "",
    etapa: typeof body.etapa === "string" ? body.etapa : "",
    status: typeof body.status === "string" ? body.status : "",
    detalhe: typeof body.detalhe === "string" ? body.detalhe : "",
  };

  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.shift();

  return new Response("ok");
}
