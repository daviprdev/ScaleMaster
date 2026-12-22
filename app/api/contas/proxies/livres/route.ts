import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "AUTH" }, { status: 401 });

  const admin = getSupabaseAdmin();
  const { count } = await admin
    .from("contas_proxies")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("status", "livre");

  return NextResponse.json({ count: count ?? 0 });
}
