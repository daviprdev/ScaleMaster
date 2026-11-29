import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isMissingSchemaError } from "@/lib/queue-insights/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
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
    .select("id, job_id, status")
    .eq("id", id)
    .maybeSingle();

  if (perfilErr) {
    if (isMissingSchemaError(perfilErr)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: perfilErr.message }, { status: 500 });
  }
  if (!perfil) return NextResponse.json({ error: "Perfil não encontrado." }, { status: 404 });

  const p = perfil as { id: string; job_id: string; status: string };
  if (p.status !== "convite" && p.status !== "aguardando_otp") {
    return NextResponse.json({ error: "Só perfis em 'convite' ou 'aguardando_otp' podem continuar." }, { status: 400 });
  }

  let body: Record<string, unknown> = {};
  try { body = await _req.json(); } catch {}

  const otp = typeof body.otp === "string" ? body.otp.trim() : "";

  if (p.status === "aguardando_otp" && !otp) {
    return NextResponse.json({ error: "OTP obrigatório para perfis aguardando código." }, { status: 400 });
  }

  const reply = otp ? `otp:${otp}` : "continuar";
  const nextStatus = p.status === "aguardando_otp" ? "criando" : "conectando";

  const { error: jobErr } = await admin
    .from("emulator_jobs")
    .update({ reply, updated_at: new Date().toISOString() })
    .eq("id", p.job_id);

  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 });

  const { error: updateErr } = await admin
    .from("ads_perfis")
    .update({ status: nextStatus })
    .eq("id", id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
