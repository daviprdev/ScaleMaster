import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { parseInstances } from "@/lib/emulador/payload";
import { parseLinhaPortal, parseProxies, type ProxyLida } from "@/lib/vps/input";
import { diagnosticar, entraNoLote, testarProxies, type ResultadoProxy } from "@/lib/vps/testar-proxy";
import { chaveProxy, decidirRam, parseCapacidade, proxiesEmUso } from "@/lib/vps/jobs";
import { proxyChaveDe, redeDe } from "@/lib/vps/load";
import { ramDoAgente } from "@/lib/vps/ram";
import { colisaoDeIdentidade, novoDevice, proximaRede, proximosIndices } from "@/lib/vps/device";
import { gerarPessoa } from "@/lib/vps/pessoa";
import { APP_AUSENTE, resolverIgAppId } from "@/lib/vps/estruturacao";
import type { VpsContaInput } from "@/lib/vps/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SQL_FALTA = "Falta aplicar o SQL supabase/vps_contas.sql no Supabase.";
const SQL_PRODUCAO = "Falta aplicar o SQL supabase/producao.sql no Supabase.";

/**
 * POST — lote da aba Produção: modelo (pools) + app Meta + Códigos OTP + Proxies.
 * Cria as contas em TODAS as VPSs conectadas do usuário (a fila é a mesma da aba
 * Contas VPS), uma proxy e um device por conta. Fotos saem da pool do modelo com
 * rodízio; textos vêm da prévia validada; link/perfil/destaque do app.
 */
export async function POST(req: NextRequest) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ error: "Supabase não configurado" }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });

  const admin = getSupabaseAdmin();

  // Modelo e app: ambos ativos e do usuário.
  const modeloId = typeof body.modeloId === "string" ? body.modeloId : "";
  const appId = typeof body.appId === "string" ? body.appId : "";
  const { data: modelo } = await admin.from("prod_modelos").select("id, nome, ativo").eq("id", modeloId).eq("user_id", user.id).maybeSingle();
  if (!modelo) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });
  if (!modelo.ativo) return NextResponse.json({ error: "O modelo está inativo." }, { status: 409 });
  // 09/12: ig_app_id agora vive em prod_apps_meta (migration prod_apps_meta_ig_app_id).
  // Fallback para NEXT_PUBLIC_META_CLIENT_ID quando a linha não tem (conta antiga).
  const { data: app } = await admin.from("prod_apps_meta").select("id, nome, link_add, perfil_destaque, nome_destaque, ig_app_id, ativo").eq("id", appId).eq("user_id", user.id).maybeSingle();
  if (!app) return NextResponse.json({ error: "App Meta não encontrado." }, { status: 404 });
  if (!app.ativo) return NextResponse.json({ error: "O app Meta está inativo." }, { status: 409 });
  const resolvido = resolverIgAppId(app, process.env.NEXT_PUBLIC_META_CLIENT_ID);
  if ("error" in resolvido) return NextResponse.json({ error: resolvido.error }, { status: 400 });
  const igAppId = resolvido.igAppId;
  // decisão: perfilDestaque, nomeDestaque e link do app são obrigatórios — sem eles o convite/aceitar quebra silencioso.
  const perfilDestaque = String(app.perfil_destaque ?? "").trim();
  const nomeDestaque = String(app.nome_destaque ?? "").trim();
  const linkAdd = String(app.link_add ?? "").trim();
  if (!perfilDestaque || !nomeDestaque || !linkAdd) return NextResponse.json({ error: `${APP_AUSENTE}: o app "${app.nome}" está sem perfilDestaque, nomeDestaque ou link.` }, { status: 400 });
  const appDoLote = { igAppId, nome: String(app.nome ?? ""), perfilDestaque, nomeDestaque, link: linkAdd };

  // OTPs: quantidade = linhas válidas; código repetido bloqueia (item 17).
  const linhasOtp = String(body.codigos ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const otps = linhasOtp.map((l) => parseLinhaPortal(l));
  if (otps.some((l) => l === null)) return NextResponse.json({ error: 'Linha de OTP fora do formato "link | código".' }, { status: 400 });
  const otpsValidas = otps as Array<{ link: string; codigo: string }>;
  if (otpsValidas.length === 0) return NextResponse.json({ error: "Nenhuma linha de OTP válida." }, { status: 400 });
  const vistas = new Set<string>();
  for (const o of otpsValidas) {
    const chave = `${o.link}|${o.codigo}`;
    if (vistas.has(chave)) return NextResponse.json({ error: `Código repetido: ${o.codigo}.` }, { status: 400 });
    vistas.add(chave);
  }

  // Proxies: uma por conta, dedupe por host:porta:usuário (item 17).
  const lidas = parseProxies(String(body.proxies ?? ""), { tipo: "http", dedupe: true });
  if ("error" in lidas) return NextResponse.json({ error: lidas.error }, { status: 400 });
  if (lidas.value.length !== otpsValidas.length) {
    return NextResponse.json({ error: `${lidas.value.length} proxy(ies) para ${otpsValidas.length} conta(s): as quantidades têm que bater.` }, { status: 400 });
  }
  const proxies = lidas.value as ProxyLida[];
  const chaves = new Set<string>();
  for (const p of proxies) {
    const chave = chaveProxy(p);
    if (chaves.has(chave)) return NextResponse.json({ error: `Proxy repetida: ${p.host}:${p.porta} com o usuário ${p.usuario}.` }, { status: 400 });
    chaves.add(chave);
  }

  // Campos de texto do lote (prévia editável): bio, sticker, destaque e link do story.
  const campo = (k: string, max: number): string => String(body[k] ?? "").trim().slice(0, max);
  const bio = campo("bio", 150);
  const legendaSticker = campo("legendaSticker", 100);
  const legendaDestaque = campo("legendaDestaque", 40);
  const linkStory = /^https:\/\/\S+$/.test(String(body.linkStory ?? "")) ? String(body.linkStory).slice(0, 300) : "";
  if (!bio) return NextResponse.json({ error: "Bio vazia." }, { status: 400 });
  if (!legendaSticker) return NextResponse.json({ error: "Legenda do sticker vazia." }, { status: 400 });
  if (!legendaDestaque) return NextResponse.json({ error: "Legenda do destaque vazia." }, { status: 400 });
  if (!linkStory) return NextResponse.json({ error: "Link do story vazio." }, { status: 400 });

  // Pools do modelo: fotos livres (rodízio com repetição permitida entre contas).
  const { data: poolRows, error: poolErr } = await admin
    .from("prod_modelo_midias")
    .select("id, pool, public_url")
    .eq("user_id", user.id)
    .eq("modelo_id", modeloId)
    .in("pool", ["perfil", "story"])
    .eq("estado", "livre");
  if (poolErr && isMissingSchemaError(poolErr)) return NextResponse.json({ error: SQL_PRODUCAO }, { status: 503 });
  if (poolErr) return NextResponse.json({ error: poolErr.message }, { status: 500 });
  const pool = (poolRows ?? []) as Array<{ id: string; pool: string; public_url: string | null }>;
  const fotosPerfil = pool.filter((r) => r.pool === "perfil" && r.public_url).map((r) => r.public_url as string);
  const fotosStory = pool.filter((r) => r.pool === "story" && r.public_url).map((r) => r.public_url as string);
  if (fotosPerfil.length === 0) return NextResponse.json({ error: "Pool de fotos de perfil vazia." }, { status: 409 });
  if (fotosStory.length === 0) return NextResponse.json({ error: "Pool de fotos de story vazia." }, { status: 409 });

  // VPSs conectadas do usuário: o lote reparte entre elas pela capacidade.
  const { data: agentes, error: agentesErr } = await admin
    .from("emulator_agents")
    .select("id, kind, instances, capacidade")
    .eq("user_id", user.id)
    .eq("kind", "vps");
  if (agentesErr && isMissingSchemaError(agentesErr)) return NextResponse.json({ error: SQL_FALTA }, { status: 503 });
  if (agentesErr) return NextResponse.json({ error: agentesErr.message }, { status: 500 });
  const vps = ((agentes ?? []) as Array<{ id: string; instances: unknown; capacidade: unknown }>).filter((a) => parseCapacidade(a.capacidade).maxLigadas >= 1);
  if (vps.length === 0) return NextResponse.json({ error: "Nenhuma VPS conectada: conecte uma na aba Contas VPS." }, { status: 409 });

  // RAM: se alguma VPS bloqueia sem HOST_TESTE, o lote não entra.
  for (const a of vps) {
    const cap = parseCapacidade(a.capacidade);
    const decisao = decidirRam(ramDoAgente(cap)?.bloqueio ?? null, cap.hostTeste === true);
    if (decisao.bloqueio) return NextResponse.json({ error: decisao.bloqueio }, { status: 409 });
  }

  // Teste de vida das proxies (mesma rotina da aba Contas VPS).
  const resultados = await testarProxies(proxies.map((p) => p.url));
  const emUso = new Map<string, string>();
  const { data: existentes } = await admin.from("emulator_jobs").select("id, status, label, input_enc").in("agent_id", vps.map((a) => a.id));
  for (const j of ((existentes ?? []) as Array<{ status: string; label: string | null; input_enc: string }>)) {
    if (j.status === "done" || j.status === "error") continue; // descartadas liberam
    const chave = proxyChaveDe(j.input_enc);
    if (chave && !emUso.has(chave)) emUso.set(chave, j.label ?? "");
  }
  for (const p of proxies) {
    const dono = emUso.get(chaveProxy(p));
    if (dono) return NextResponse.json({ error: `A proxy ${p.host}:${p.porta} já está em uso pela conta @${dono}.` }, { status: 409 });
  }
  const problemas: Array<{ linha: number; hostPorta: string; estado: string; motivo: string }> = [];
  const vivas: ProxyLida[] = [];
  const testeDe = new Map<string, ResultadoProxy>();
  proxies.forEach((p, i) => {
    const r = resultados[i];
    testeDe.set(p.url, r);
    if (entraNoLote(r.estado)) vivas.push(p);
    else problemas.push({ linha: i + 1, hostPorta: `${p.host}:${p.porta}`, estado: r.estado, motivo: r.motivo });
  });
  if (vivas.length === 0) {
    const diagnostico = await diagnosticar(resultados, proxies[0], "").catch(() => null);
    return NextResponse.json({ error: `Nenhuma proxy passou no teste.${diagnostico ? ` ${diagnostico}` : ""}`, problemas }, { status: 409 });
  }
  if (vivas.length < otpsValidas.length) {
    return NextResponse.json({ error: `Só ${vivas.length} de ${otpsValidas.length} proxies passaram no teste: nada foi enviado.`, problemas }, { status: 409 });
  }

  // Quantidade final = menor entre OTPs e proxies vivas (iguais por validação).
  const quantidade = Math.min(vivas.length, otpsValidas.length);

  // Redes e identidades: um /24 novo para o lote, colisão aborta (mesma regra da aba Contas VPS).
  const redesExistentes = ((existentes ?? []) as Array<{ input_enc: string }>)
    .map((j) => redeDe(j.input_enc)?.rede ?? 0)
    .filter((r) => r !== 0);
  let redeDoLote: number;
  try {
    redeDoLote = proximaRede(redesExistentes);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 409 });
  }

  const loteId = randomUUID();
  const now = new Date().toISOString();
  const criados: string[] = [];
  // Reparte as contas entre as VPSs em rodízio pela quantidade (1 conta por vez cada VPS pega).
  let vpsIdx = 0;
  for (let i = 0; i < quantidade; i++) {
    const agente = vps[vpsIdx % vps.length];
    vpsIdx += 1;
    const cap = parseCapacidade(agente.capacidade);
    const ocupados: number[] = parseInstances(agente.instances).map((inst) => inst.index);
    const indices = proximosIndices(ocupados, 1);
    const proxy = vivas[i];
    const otp = otpsValidas[i];
    const pessoa = gerarPessoa({ usados: new Set() });
    const device = novoDevice("aleatorio", proxy.pais ?? "BR", indices[0], redeDoLote);
    const input: VpsContaInput = {
      proxy: proxy.url,
      pais: device.pais,
      versaoIg: cap.versoesIg[0] ?? "",
      perfil: "aleatorio",
      provedorEmail: "portal",
      portalLink: otp.link,
      portalCodigo: otp.codigo,
      conta: { email: otp.link, senha: pessoa.senha, nome: pessoa.nome, usuario: pessoa.usuario, nascimento: pessoa.nascimento },
      imap: { host: otp.link, porta: 443, usuario: otp.link, senha: otp.codigo },
      device,
      fotoPerfil: fotosPerfil[i % fotosPerfil.length],
      posCriacao: { bio, legendaSticker, legendaDestaque, linkStory },
      app: appDoLote,
    };
    const { data: job, error } = await admin
      .from("emulator_jobs")
      .insert({
        user_id: user.id,
        agent_id: agente.id,
        kind: "nova-conta",
        label: pessoa.usuario,
        template_index: 0,
        lote_id: loteId,
        versao_ig: input.versaoIg,
        input_enc: encrypt(JSON.stringify(input)),
        created_at: now,
      })
      .select("id")
      .single();
    if (error) return NextResponse.json({ error: error.message, criados }, { status: 500 });
    criados.push(job!.id);
  }

  return NextResponse.json({ loteId, enviadas: criados.length, criados, problemas });
}
