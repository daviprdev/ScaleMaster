import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { generateAgentToken, hashToken } from "@/lib/ads/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const token = generateAgentToken();
  const hash = hashToken(token);

  const { data: agent, error } = await admin
    .from("emulator_agents")
    .insert({
      user_id: user.id,
      token_hash: hash,
      kind: "ads",
      slots: 22,
    })
    .select("id")
    .single();

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: "Falta aplicar o SQL supabase/ads_contas.sql no Supabase." }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ id: agent.id, token });
}
