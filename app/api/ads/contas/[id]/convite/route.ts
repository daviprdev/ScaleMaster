import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!bearer) return NextResponse.json({ error: "Token obrigatório" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const hash = hashToken(bearer);

  const { data: agent } = await admin
    .from("emulator_agents")
    .select("user_id")
    .eq("token_hash", hash)
    .eq("kind", "ads")
    .maybeSingle();

  if (!agent) return NextResponse.json({ error: "Agente não encontrado" }, { status: 401 });

  const { data: perfil, error: perfilErr } = await admin
    .from("ads_perfis")
    .select("id, job_id, status, username")
    .eq("id", id)
    .maybeSingle();

  if (perfilErr) return NextResponse.json({ error: perfilErr.message }, { status: 500 });
  if (!perfil) return NextResponse.json({ error: "Perfil não encontrado" }, { status: 404 });

  const p = perfil as { id: string; job_id: string; status: string; username: string | null };

  if (p.status !== "criando" && p.status !== "fila") {
    return NextResponse.json({ error: `Status '${p.status}' não permite pedir convite` }, { status: 400 });
  }

  const { error: updateErr } = await admin
    .from("ads_perfis")
    .update({ status: "convite" })
    .eq("id", id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  const { error: jobErr } = await admin
    .from("emulator_jobs")
    .update({ reply: null, updated_at: new Date().toISOString() })
    .eq("id", p.job_id);

  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 });

  return NextResponse.json({ ok: true, username: p.username });
}
