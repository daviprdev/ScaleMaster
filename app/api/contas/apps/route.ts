import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const { data: apps } = await admin
    .from("prod_apps_meta")
    .select("id, app_name, modo, contas_conectadas, limite_testers")
    .eq("user_id", user.id)
    .order("app_name");

  return NextResponse.json({ apps: apps ?? [] });
}
