import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { loadAds } from "@/lib/ads/load";
import { hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function resolveUserId(req: NextRequest): Promise<string | null> {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";

  if (bearer) {
    const admin = getSupabaseAdmin();
    const hash = hashToken(bearer);
    const { data: agent } = await admin
      .from("emulator_agents")
      .select("user_id")
      .eq("token_hash", hash)
      .eq("kind", "ads")
      .maybeSingle();
    return (agent as { user_id: string } | null)?.user_id ?? null;
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

export async function GET(req: NextRequest) {
  const userId = await resolveUserId(req);
  if (!userId) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  try {
    const admin = getSupabaseAdmin();
    const data = await loadAds(admin, userId);
    return NextResponse.json(data);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
