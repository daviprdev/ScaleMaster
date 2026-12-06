import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hashToken } from "@/lib/ads/token";
import { encrypt } from "@/lib/encrypt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRING_FIELDS = [
  "username", "email", "birthday", "nome", "proxy", "sessaoProxy",
] as const;

const ENCRYPTED_FIELDS = [
  "password", "totpSecret",
] as const;

export async function PUT(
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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo inválido" }, { status: 400 });
  }

  const { data: perfil } = await admin
    .from("ads_perfis")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (!perfil) return NextResponse.json({ error: "Perfil não encontrado" }, { status: 404 });

  const updates: Record<string, unknown> = {};

  for (const key of STRING_FIELDS) {
    if (typeof body[key] === "string") {
      const col = key === "sessaoProxy" ? "sessao_proxy" : key;
      updates[col] = body[key];
    }
  }

  for (const key of ENCRYPTED_FIELDS) {
    if (typeof body[key] === "string") {
      const col = key === "totpSecret" ? "totp_secret_enc" : "password_enc";
      updates[col] = encrypt(body[key] as string);
    }
  }

  if (typeof body.fingerprint === "object" && body.fingerprint !== null) {
    updates.fingerprint = body.fingerprint;
  }

  if (typeof body.cookies === "string") {
    updates.cookies_enc = encrypt(body.cookies as string);
  }

  if (typeof body.proxyIp === "string") {
    updates.proxy_ip = body.proxyIp;
  }

  if (typeof body.criadoEm === "string") {
    updates.criado_em = body.criadoEm;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "Nada para salvar" }, { status: 400 });
  }

  const { error } = await admin
    .from("ads_perfis")
    .update(updates)
    .eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
