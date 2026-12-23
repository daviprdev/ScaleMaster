import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

// ─────────────── Token / Hash ───────────────

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function secureEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export type AgentAuthResult =
  | { ok: true; agente: { id: string; nome: string; slots: number } }
  | { ok: false; response: NextResponse };

export async function requireAgentAuth(req: Request): Promise<AgentAuthResult> {
  const header = req.headers.get("authorization");
  if (!header || !header.startsWith("Bearer smag_")) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const token = header.slice(7);
  const hash = hashToken(token);

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("contas_agentes")
    .select("id, nome, slots")
    .eq("token_sha256", hash)
    .single();

  if (error || !data) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  return { ok: true, agente: data };
}

// ─────────────── Lease / Claim ───────────────

const LEASE_MS = 90_000;
const MAX_TENTATIVAS = 3;

export interface SyncPayload {
  agente_id: string;
  versao: string;
  slots: number;
  capacidade: { livre_mb: number; vcpu: number; disco_livre_gb: number; em_espera?: number };
  tarefas: Array<{
    id: string;
    status: "rodando" | "done" | "falha" | "aguardando_humano";
    passo?: string;
    erro?: string;
    ms?: number;
    aguardando?: string;
    print_url?: string;
  }>;
}

export interface ComandoOut {
  id: string;
  kind: string;
  conta_id: string;
  payload: Record<string, unknown>;
}

export interface RespostaOut {
  id: string;
  resposta: string;
}

export async function processSync(
  agente: { id: string; slots: number },
  body: SyncPayload,
): Promise<{ comandos: ComandoOut[]; respostas: RespostaOut[] }> {
  const admin = getSupabaseAdmin();
  const agora = new Date();

  await admin
    .from("contas_agentes")
    .update({
      ultimo_sync: agora.toISOString(),
      versao: body.versao,
      slots: body.slots,
      capacidade: body.capacidade,
    })
    .eq("id", agente.id);

  for (const t of body.tarefas) {
    if (t.status === "done" || t.status === "falha") {
      await admin
        .from("contas_comandos")
        .update({
          status: t.status,
          resultado: { erro: t.erro ?? null, ms: t.ms ?? null },
        })
        .eq("id", t.id)
        .eq("status", "rodando");

      const { data: cmd } = await admin
        .from("contas_comandos")
        .select("conta_id, kind, payload")
        .eq("id", t.id)
        .single();
      if (cmd) {
        await advanceContaStatus(admin, cmd.conta_id, cmd.kind, t.status, t.erro ?? null, cmd.payload);
      }
    }

    if (t.status === "aguardando_humano") {
      await admin
        .from("contas_comandos")
        .update({
          status: "aguardando_humano",
          aguardando: t.aguardando ?? null,
          resultado: { erro: t.erro ?? null, print_url: t.print_url ?? null },
        })
        .eq("id", t.id)
        .eq("status", "rodando");
    }

    if (t.status === "rodando" && t.passo) {
      const { data: cmdRef } = await admin
        .from("contas_comandos")
        .select("conta_id")
        .eq("id", t.id)
        .single();
      if (cmdRef) {
        await admin
          .from("contas_eventos")
          .insert({ conta_id: cmdRef.conta_id, passo: t.passo, ms: t.ms ?? null, print_url: t.print_url ?? null });
      }
    }
  }

  // Respostas para comandos em aguardando_humano que receberam resposta
  const { data: comRespostas } = await admin
    .from("contas_comandos")
    .select("id, resposta")
    .eq("status", "aguardando_humano")
    .not("resposta", "is", null);

  const respostas: RespostaOut[] = (comRespostas ?? []).map((r: any) => ({
    id: r.id,
    resposta: r.resposta,
  }));

  // decisão: disco baixo no agente = não entrega novos comandos
  if (body.capacidade.disco_livre_gb < 20) {
    return { comandos: [], respostas };
  }

  const emEspera = body.capacidade.em_espera ?? 0;
  const rodando = body.tarefas.filter((t) => t.status === "rodando" || t.status === "aguardando_humano").length;
  const slotsLivres = body.slots - rodando - emEspera;
  if (slotsLivres <= 0) return { comandos: [], respostas };

  const leaseAte = new Date(agora.getTime() + LEASE_MS).toISOString();

  // Reclama comandos com lease vencido (tentativas < MAX)
  const { data: vencidos } = await admin
    .from("contas_comandos")
    .select("id, kind, conta_id, payload, tentativas")
    .eq("status", "rodando")
    .lt("lease_ate", agora.toISOString())
    .lt("tentativas", MAX_TENTATIVAS)
    .limit(slotsLivres);

  const comandos: ComandoOut[] = [];

  if (vencidos && vencidos.length > 0) {
    for (const v of vencidos) {
      await admin
        .from("contas_comandos")
        .update({
          status: "rodando",
          lease_ate: leaseAte,
          tentativas: (v.tentativas ?? 0) + 1,
        })
        .eq("id", v.id);
      comandos.push({ id: v.id, kind: v.kind, conta_id: v.conta_id, payload: v.payload as Record<string, unknown> });
    }
  }

  // Marca comandos vencidos com 3+ tentativas como falha
  const { data: falhados } = await admin
    .from("contas_comandos")
    .select("id, conta_id, kind, payload")
    .eq("status", "rodando")
    .lt("lease_ate", agora.toISOString())
    .gte("tentativas", MAX_TENTATIVAS);

  if (falhados && falhados.length > 0) {
    for (const f of falhados) {
      await admin
        .from("contas_comandos")
        .update({ status: "falha", resultado: { erro: "MAX_TENTATIVAS" } })
        .eq("id", f.id);
      await advanceContaStatus(admin, f.conta_id, f.kind, "falha", "MAX_TENTATIVAS", f.payload);
    }
  }

  const restante = slotsLivres - comandos.length;
  if (restante > 0) {
    // decisão: só entrega comandos com disponivel_em <= now()
    const { data: pendentes } = await admin
      .from("contas_comandos")
      .select("id, kind, conta_id, payload")
      .eq("status", "pendente")
      .lte("disponivel_em", agora.toISOString())
      .order("criado_em", { ascending: true })
      .limit(restante);

    if (pendentes) {
      for (const p of pendentes) {
        await admin
          .from("contas_comandos")
          .update({ status: "rodando", lease_ate: leaseAte, tentativas: 1 })
          .eq("id", p.id)
          .eq("status", "pendente");
        comandos.push({ id: p.id, kind: p.kind, conta_id: p.conta_id, payload: p.payload as Record<string, unknown> });
      }
    }
  }

  return { comandos, respostas };
}

// ─────────────── Máquina de estados ───────────────
// pendente → cadastrando → cadastrada → perfil → convidando → aguardando_aceite
// → aceitando → oauth → conectada → aquecendo → pronta
// falha a partir de qualquer estado

type AdminClient = ReturnType<typeof getSupabaseAdmin>;

async function advanceContaStatus(
  admin: AdminClient,
  contaId: string,
  kind: string,
  result: "done" | "falha",
  erro: string | null,
  payload?: any,
) {
  const now = new Date().toISOString();
  if (result === "falha") {
    await admin
      .from("contas")
      .update({ status: "falha", erro, atualizado_em: now })
      .eq("id", contaId);
    return;
  }

  // Transições done por kind
  switch (kind) {
    case "cadastrar": {
      await admin.from("contas").update({ status: "cadastrada", atualizado_em: now }).eq("id", contaId);
      await admin.from("contas_comandos").insert({
        conta_id: contaId,
        kind: "perfil",
        payload: {},
        status: "pendente",
      });
      break;
    }
    case "perfil": {
      await admin.from("contas").update({ status: "convidando", atualizado_em: now }).eq("id", contaId);
      await admin.from("contas_comandos").insert({
        conta_id: contaId,
        kind: "convidar",
        payload: {},
        status: "pendente",
      });
      break;
    }
    case "convidar": {
      const espera = Number(process.env.AGENTE_CONVITE_ESPERA_MS) || 120_000;
      const disponivel = new Date(Date.now() + espera).toISOString();
      await admin.from("contas").update({ status: "aguardando_aceite", convidado_em: now, atualizado_em: now }).eq("id", contaId);
      await admin.from("contas_comandos").insert({
        conta_id: contaId,
        kind: "aceitar_convite",
        payload: {},
        status: "pendente",
        disponivel_em: disponivel,
      });
      break;
    }
    case "aceitar_convite": {
      await admin.from("contas").update({ status: "oauth", atualizado_em: now }).eq("id", contaId);
      await admin.from("contas_comandos").insert({
        conta_id: contaId,
        kind: "oauth",
        payload: {},
        status: "pendente",
      });
      break;
    }
    case "oauth": {
      await admin.from("contas").update({ status: "conectada", atualizado_em: now }).eq("id", contaId);
      const { data: conta } = await admin.from("contas").select("lote_id").eq("id", contaId).single();
      if (conta) {
        const { data: lote } = await admin.from("contas_lotes").select("app_id").eq("id", conta.lote_id).single();
        if (lote) {
          await admin.rpc("contas_app_conectada", { p_app: lote.app_id });
        }
      }
      await admin.from("contas_comandos").insert({
        conta_id: contaId,
        kind: "aquecer",
        payload: { dia: 1 },
        status: "pendente",
      });
      break;
    }
    case "aquecer": {
      const dia = payload?.dia ?? 1;
      const pronta = payload?.pronta ?? (dia >= 3);
      if (pronta) {
        await admin.from("contas").update({ status: "pronta", atualizado_em: now }).eq("id", contaId);
      } else {
        // próximo dia com disponivel_em de 20h
        const disponivel = new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString();
        await admin.from("contas_comandos").insert({
          conta_id: contaId,
          kind: "aquecer",
          payload: { dia: dia + 1 },
          status: "pendente",
          disponivel_em: disponivel,
        });
      }
      break;
    }
    case "excluir": {
      await admin.from("contas").update({ status: "falha", erro: "excluida", atualizado_em: now }).eq("id", contaId);
      break;
    }
  }
}

// ─────────────── Resultado / Resposta Humana ───────────────

export async function submitResult(
  comandoId: string,
  body: { status: "done" | "falha" | "aguardando_humano"; erro?: string; dados?: Record<string, unknown>; aguardando?: string; print_url?: string },
): Promise<NextResponse> {
  const admin = getSupabaseAdmin();

  const { data: cmd } = await admin
    .from("contas_comandos")
    .select("id, status, conta_id, kind, payload")
    .eq("id", comandoId)
    .single();

  if (!cmd) return NextResponse.json({ error: "Comando nao encontrado" }, { status: 404 });
  if (cmd.status !== "rodando" && cmd.status !== "aguardando_humano") {
    return NextResponse.json({ error: "Comando nao esta em execucao" }, { status: 409 });
  }

  const resultado = { erro: body.erro ?? null, ...(body.dados ?? {}) };

  if (body.status === "aguardando_humano") {
    await admin
      .from("contas_comandos")
      .update({
        status: "aguardando_humano",
        aguardando: body.aguardando ?? null,
        resultado: { ...resultado, print_url: body.print_url ?? null },
      })
      .eq("id", comandoId);
    return NextResponse.json({ ok: true });
  }

  await admin
    .from("contas_comandos")
    .update({ status: body.status, resultado, aguardando: null, resposta: null })
    .eq("id", comandoId);

  if (body.status === "done" || body.status === "falha") {
    await advanceContaStatus(admin, cmd.conta_id, cmd.kind, body.status, body.erro ?? null, cmd.payload);
  }

  if (body.dados?.usuario) {
    await admin.from("contas").update({ usuario: body.dados.usuario as string, atualizado_em: new Date().toISOString() }).eq("id", cmd.conta_id);
  }
  if (body.dados?.email) {
    await admin.from("contas").update({ email: body.dados.email as string, atualizado_em: new Date().toISOString() }).eq("id", cmd.conta_id);
  }
  if (body.dados?.senha_cript) {
    await admin.from("contas").update({ senha_cript: body.dados.senha_cript as string, atualizado_em: new Date().toISOString() }).eq("id", cmd.conta_id);
  }
  if (body.dados?.perfil_tar_url) {
    await admin.from("contas").update({ perfil_tar_url: body.dados.perfil_tar_url as string, atualizado_em: new Date().toISOString() }).eq("id", cmd.conta_id);
  }

  return NextResponse.json({ ok: true });
}

export async function submitHumanResponse(
  comandoId: string,
  body: { resposta: string },
): Promise<NextResponse> {
  const admin = getSupabaseAdmin();

  const { data: cmd } = await admin
    .from("contas_comandos")
    .select("id, status")
    .eq("id", comandoId)
    .single();

  if (!cmd) return NextResponse.json({ error: "Comando nao encontrado" }, { status: 404 });
  if (cmd.status !== "aguardando_humano") {
    return NextResponse.json({ error: "Comando nao aguarda resposta humana" }, { status: 409 });
  }

  await admin
    .from("contas_comandos")
    .update({
      resposta: body.resposta,
      lease_ate: new Date(Date.now() + LEASE_MS).toISOString(),
    })
    .eq("id", comandoId);

  return NextResponse.json({ ok: true });
}

// ─────────────── Lote ───────────────

export interface LoteInput {
  app_id: string;
  modelo_id: string;
  quantidade: number;
  user_id: string;
  portal_url: string;
  oauth_link: string;
  codigos_portal: string[];
}

export async function validateAndCreateLote(input: LoteInput): Promise<{ ok: true; lote_id: string } | { ok: false; error: string; field: string }> {
  const admin = getSupabaseAdmin();

  if (input.quantidade < 1 || input.quantidade > 12) {
    return { ok: false, error: "Quantidade deve ser entre 1 e 12", field: "quantidade" };
  }

  if (!input.portal_url) {
    return { ok: false, error: "URL do portal obrigatoria", field: "portal_url" };
  }

  if (!input.oauth_link) {
    return { ok: false, error: "Link OAuth obrigatorio", field: "oauth_link" };
  }

  if (!input.codigos_portal || input.codigos_portal.length !== input.quantidade) {
    return { ok: false, error: `codigos_portal deve ter exatamente ${input.quantidade} codigos (recebeu ${input.codigos_portal?.length ?? 0})`, field: "codigos_portal" };
  }

  const { data: app } = await admin
    .from("prod_apps_meta")
    .select("id, link_add, contas_conectadas, limite_testers, ativo")
    .eq("id", input.app_id)
    .single();

  if (!app) return { ok: false, error: "App nao encontrado", field: "app_id" };
  if (!app.ativo) return { ok: false, error: "App inativo", field: "app_id" };

  const vagas = app.limite_testers - app.contas_conectadas;
  if (input.quantidade > vagas) {
    return { ok: false, error: `App tem apenas ${vagas} vagas (limite ${app.limite_testers}, usadas ${app.contas_conectadas})`, field: "app_id" };
  }

  const { data: modelo } = await admin
    .from("prod_modelos")
    .select("id, ativo")
    .eq("id", input.modelo_id)
    .single();

  if (!modelo) return { ok: false, error: "Modelo nao encontrado", field: "modelo_id" };
  if (!modelo.ativo) return { ok: false, error: "Modelo inativo", field: "modelo_id" };

  const { count: midiaLivre } = await admin
    .from("prod_modelo_midias")
    .select("id", { count: "exact", head: true })
    .eq("modelo_id", input.modelo_id)
    .eq("pool", "perfil")
    .eq("estado", "livre");

  if ((midiaLivre ?? 0) < input.quantidade) {
    return { ok: false, error: `Modelo tem apenas ${midiaLivre ?? 0} midias de perfil livres (precisa de ${input.quantidade})`, field: "modelo_id" };
  }

  const { count: proxiesLivres } = await admin
    .from("contas_proxies")
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.user_id)
    .eq("status", "livre");

  if ((proxiesLivres ?? 0) < input.quantidade) {
    return { ok: false, error: `Apenas ${proxiesLivres ?? 0} proxies livres (precisa de ${input.quantidade})`, field: "proxies" };
  }

  const { data: lote, error: loteErr } = await admin
    .from("contas_lotes")
    .insert({
      user_id: input.user_id,
      app_id: input.app_id,
      modelo_id: input.modelo_id,
      quantidade: input.quantidade,
      portal_url: input.portal_url,
      oauth_link: input.oauth_link,
      codigos_portal: input.codigos_portal,
      status: "rodando",
    })
    .select("id")
    .single();

  if (loteErr || !lote) {
    return { ok: false, error: loteErr?.message ?? "Erro ao criar lote", field: "lote" };
  }

  const { data: proxies } = await admin
    .from("contas_proxies")
    .select("id")
    .eq("user_id", input.user_id)
    .eq("status", "livre")
    .limit(input.quantidade);

  if (!proxies || proxies.length < input.quantidade) {
    await admin.from("contas_lotes").update({ status: "falha" }).eq("id", lote.id);
    return { ok: false, error: "Proxies foram consumidos entre a validacao e a alocacao", field: "proxies" };
  }

  for (let i = 0; i < input.quantidade; i++) {
    const proxyId = proxies[i].id;
    const codigoPortal = input.codigos_portal[i];

    await admin
      .from("contas_proxies")
      .update({ status: "em_uso" })
      .eq("id", proxyId)
      .eq("status", "livre");

    const { data: conta } = await admin
      .from("contas")
      .insert({
        lote_id: lote.id,
        user_id: input.user_id,
        status: "pendente",
        proxy_id: proxyId,
        link_add: input.oauth_link,
        portal_codigo: codigoPortal,
      })
      .select("id")
      .single();

    if (conta) {
      await admin
        .from("contas_proxies")
        .update({ conta_id: conta.id })
        .eq("id", proxyId);

      await admin
        .from("contas_comandos")
        .insert({
          conta_id: conta.id,
          kind: "cadastrar",
          payload: { portal_url: input.portal_url, portal_codigo: codigoPortal },
          status: "pendente",
        });
    }
  }

  return { ok: true, lote_id: lote.id };
}
