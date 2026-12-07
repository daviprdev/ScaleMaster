import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { loadProducao } from "@/lib/producao/load";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET — modelos (com pools) e apps Meta da aba Produção.
export async function GET() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ error: "Supabase não configurado" }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  try {
    return NextResponse.json(await loadProducao(getSupabaseAdmin(), user.id));
  } catch (e) {
    console.error("[producao] leitura falhou:", (e as Error).message);
    return NextResponse.json({ error: "Não foi possível ler os modelos. Tente de novo." }, { status: 500 });
  }
}
