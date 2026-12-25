import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

// Hard-reset: removes all pending/publishing scheduled_posts and orphaned
// pending_containers for the authenticated user. Filas automáticas do Postar são
// pausadas antes: ativas, recriariam os posts na rodada seguinte do cron.
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const admin = getSupabaseAdmin() as any;

  const { data: autoQueues } = await admin
    .from("distribute_campaigns")
    .select("*")
    .eq("user_id", user.id)
    .eq("status", "active");
  const autoIds = ((autoQueues ?? []) as { id: string; min_views?: number | null }[])
    .filter((c) => c.min_views != null)
    .map((c) => c.id);
  if (autoIds.length) {
    const { error } = await admin
      .from("distribute_campaigns")
      .update({ status: "paused", paused_at: new Date().toISOString() })
      .in("id", autoIds);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const [postsRes, containersRes] = await Promise.all([
    admin
      .from("scheduled_posts")
      .delete({ count: "exact" })
      .eq("user_id", user.id)
      .in("status", ["pending", "publishing"]),

    admin
      .from("pending_containers")
      .delete({ count: "exact" })
      .eq("user_id", user.id)
      .in("status", ["pending", "processing"]),
  ]);

  if (postsRes.error) {
    console.error("[clear-pending] scheduled_posts error:", postsRes.error);
    return NextResponse.json({ error: postsRes.error.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    paused_queues: autoIds.length,
    deleted: {
      scheduled_posts: postsRes.count ?? 0,
      pending_containers: containersRes.count ?? 0,
    },
  });
}
