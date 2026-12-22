import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const { data: modelos } = await admin
    .from("prod_modelos")
    .select("id, nome")
    .eq("user_id", user.id)
    .eq("ativo", true)
    .order("nome");

  return NextResponse.json({ modelos: modelos ?? [] });
}
