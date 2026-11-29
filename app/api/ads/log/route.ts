import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const clients = new Set<ReadableStreamDefaultController>();
const buffer: string[] = [];
const MAX_BUFFER = 200;

function pushLogEntry(entry: Record<string, unknown>) {
  const line = `data: ${JSON.stringify(entry)}\n\n`;
  buffer.push(line);
  if (buffer.length > MAX_BUFFER) buffer.shift();
  for (const ctrl of clients) {
    try {
      ctrl.enqueue(new TextEncoder().encode(line));
    } catch {
      clients.delete(ctrl);
    }
  }
}

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return new Response("Não autenticado", { status: 401 });
  }

  let ctrl: ReadableStreamDefaultController | null = null;
  const stream = new ReadableStream({
    start(controller) {
      ctrl = controller;
      clients.add(controller);
      for (const line of buffer) {
        try { controller.enqueue(new TextEncoder().encode(line)); } catch {}
      }
    },
    cancel() {
      if (ctrl) clients.delete(ctrl);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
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

  const entry = {
    hora: typeof body.hora === "string" ? body.hora : new Date().toISOString().slice(11, 23),
    perfil: typeof body.perfil === "string" ? body.perfil : "",
    username: typeof body.username === "string" ? body.username : "",
    etapa: typeof body.etapa === "string" ? body.etapa : "",
    status: typeof body.status === "string" ? body.status : "",
    detalhe: typeof body.detalhe === "string" ? body.detalhe : "",
  };

  pushLogEntry(entry);
  return new Response("ok");
}
