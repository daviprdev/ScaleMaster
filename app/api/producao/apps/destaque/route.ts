import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { PC_INDEX } from "@/lib/emulador/payload";
import { validarLinkAdd } from "@/lib/producao/apps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Nome da tarefa no agente (agente-vps/tarefas/destaque-do-app.mjs). */
const TAREFA_DESTAQUE = "destaque-do-app";

// POST { id } — "Refazer destaque" (item C.3): enfileira a tarefa destaque-do-app no agente da VPS, na
// "instância" -1 (navegador do operador, conta hospedeira do app). Uma por app de cada vez.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ error: "App não informado." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: app, error: appErr } = await admin
    .from("prod_apps_meta")
    .select("id, nome, link_add, perfil_destaque, nome_destaque")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (appErr) return NextResponse.json({ error: appErr.message }, { status: 500 });
  if (!app) return NextResponse.json({ error: "App Meta não encontrado." }, { status: 404 });
  const perfil = String(app.perfil_destaque ?? "").trim();
  const nomeDestaque = String(app.nome_destaque ?? "").trim();
  const link = String(app.link_add ?? "").trim();
  if (!perfil || !nomeDestaque) return NextResponse.json({ error: `O app "${app.nome}" está sem perfil ou nome do destaque.` }, { status: 400 });
  const erroLink = validarLinkAdd(link);
  if (erroLink) return NextResponse.json({ error: erroLink }, { status: 400 });

  const { data: agentes, error: agErr } = await admin.from("emulator_agents").select("id, kind").eq("user_id", user.id).eq("kind", "vps");
  if (isMissingSchemaError(agErr)) return NextResponse.json({ error: "Falta aplicar o SQL supabase/vps_contas.sql no Supabase." }, { status: 503 });
  if (agErr) return NextResponse.json({ error: agErr.message }, { status: 500 });
  const agente = (agentes ?? [])[0] as { id: string } | undefined;
  if (!agente) return NextResponse.json({ error: "Nenhuma VPS de contas ligada a esta conta." }, { status: 404 });

  const { data: aberto, error: abertoErr } = await admin
    .from("emulator_commands")
    .select("id, params")
    .eq("agent_id", agente.id)
    .eq("task", TAREFA_DESTAQUE)
    .in("status", ["queued", "running"]);
  if (abertoErr) return NextResponse.json({ error: abertoErr.message }, { status: 500 });
  if ((aberto ?? []).some((c) => (c.params as { appId?: string } | null)?.appId === app.id)) {
    return NextResponse.json({ error: "O destaque deste app já está sendo refeito." }, { status: 409 });
  }

  const { data, error } = await admin
    .from("emulator_commands")
    .insert({
      user_id: user.id,
      agent_id: agente.id,
      instance_index: PC_INDEX,
      action: "task",
      task: TAREFA_DESTAQUE,
      params: { appId: app.id, perfil, nomeDestaque, link },
    })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ comandoId: data!.id });
}
