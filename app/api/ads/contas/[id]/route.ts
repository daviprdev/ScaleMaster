import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return NextResponse.json({ error: "Token ausente" }, { status: 401 });

  const hash = hashToken(token);
  const admin = getSupabaseAdmin();

  const { data: agent } = await admin
    .from("emulator_agents")
    .select("id")
    .eq("token_hash", hash)
    .eq("kind", "ads")
    .maybeSingle();

  if (!agent) return NextResponse.json({ error: "Agente não encontrado" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido" }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (typeof body.status === "string") updates.status = body.status;
  if (typeof body.motivo === "string") updates.motivo = body.motivo;
  if (typeof body.perfilId === "string") updates.perfil_id = body.perfilId;
  if (typeof body.username === "string") updates.username = body.username;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "Nada para atualizar" }, { status: 400 });
  }

  const { error } = await admin
    .from("ads_perfis")
    .update(updates)
    .eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin();

  const { data: perfil, error: perfilErr } = await admin
    .from("ads_perfis")
    .select("id, job_id")
    .eq("id", id)
    .maybeSingle();

  if (perfilErr) {
    if (isMissingSchemaError(perfilErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: perfilErr.message }, { status: 500 });
  }
  if (!perfil) return NextResponse.json({ error: "Perfil não encontrado." }, { status: 404 });

  const p = perfil as { id: string; job_id: string };

  const { error: updateErr } = await admin
    .from("ads_perfis")
    .update({ status: "removida" })
    .eq("id", id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  const { error: jobErr } = await admin
    .from("emulator_jobs")
    .update({ status: "error", error: "Removido pelo painel", updated_at: new Date().toISOString() })
    .eq("id", p.job_id);

  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
