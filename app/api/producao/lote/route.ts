import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { parseLinhaPortal, parseProxies, type ProxyLida } from "@/lib/vps/input";
import { diagnosticar, testarProxies } from "@/lib/vps/testar-proxy";
import { chaveProxy, decidirRam, parseCapacidade } from "@/lib/vps/jobs";
import { ramDoAgente } from "@/lib/vps/ram";
import { proximaRede, proximosIndices } from "@/lib/vps/device";
import { ErroDeLote, carregarEstadoVps, conferirProxiesEmUso, escolherProxies, gerarDeviceIsolado, gravarContaComDevice, registrarIpsUsados, unirEmUso, type ProblemaProxy } from "@/lib/vps/criar-lote";
import { gerarPessoa } from "@/lib/vps/pessoa";
import { APP_AUSENTE, resolverIgAppId } from "@/lib/vps/estruturacao";
import { LIMITE_TESTERS_PADRAO, modoDoApp } from "@/lib/producao/apps";
import type { VpsContaInput } from "@/lib/vps/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SQL_FALTA = "Falta aplicar o SQL supabase/vps_contas.sql no Supabase.";
const SQL_PRODUCAO = "Falta aplicar o SQL supabase/producao.sql no Supabase.";

/**
 * POST — rota ÚNICA de lote da aba Produção (09/12): modelo (pools) + app Meta + Códigos OTP + Proxies.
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
  const { data: app } = await admin.from("prod_apps_meta").select("id, nome, link_add, perfil_destaque, nome_destaque, ig_app_id, modo, contas_conectadas, limite_testers, ativo").eq("id", appId).eq("user_id", user.id).maybeSingle();
  if (!app) return NextResponse.json({ error: "App Meta não encontrado." }, { status: 404 });
  if (!app.ativo) return NextResponse.json({ error: "O app Meta está inativo." }, { status: 409 });
  const modo = modoDoApp(app.modo);
  const conectadas = Number(app.contas_conectadas ?? 0);
  const limiteTesters = Number(app.limite_testers ?? LIMITE_TESTERS_PADRAO);
  if (conectadas >= limiteTesters) return NextResponse.json({ error: `app no limite de testadores (${conectadas}/${limiteTesters}).` }, { status: 409 });
  const resolvido = resolverIgAppId(app, process.env.NEXT_PUBLIC_META_CLIENT_ID);
  if ("error" in resolvido) return NextResponse.json({ error: resolvido.error }, { status: 400 });
  const igAppId = resolvido.igAppId;
  // decisão: perfilDestaque, nomeDestaque e link do app são obrigatórios — sem eles o convite/aceitar quebra silencioso.
  const perfilDestaque = String(app.perfil_destaque ?? "").trim();
  const nomeDestaque = String(app.nome_destaque ?? "").trim();
  const linkAdd = String(app.link_add ?? "").trim();
  if (!perfilDestaque || !nomeDestaque || !linkAdd) return NextResponse.json({ error: `${APP_AUSENTE}: o app "${app.nome}" está sem perfilDestaque, nomeDestaque ou link.` }, { status: 400 });
  const appDoLote = { appId: String(app.id), modo, igAppId, nome: String(app.nome ?? ""), perfilDestaque, nomeDestaque, link: linkAdd };

  // OTPs: quantidade = linhas válidas; código repetido bloqueia (item 17).
  const linhasOtp = String(body.codigos ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const otps = linhasOtp.map((l) => parseLinhaPortal(l));
  if (otps.some((l) => l === null)) return NextResponse.json({ error: 'Linha de OTP fora do formato "link | código".' }, { status: 400 });
  const otpsValidas = otps as Array<{ link: string; codigo: string }>;
  if (otpsValidas.length === 0) return NextResponse.json({ error: "Nenhuma linha de OTP válida." }, { status: 400 });
  // decisão: o lote inteiro tem que caber nas vagas de tester que sobram no app.
  if (otpsValidas.length > limiteTesters - conectadas) return NextResponse.json({ error: `O app "${app.nome}" tem ${limiteTesters - conectadas} vaga(s) de tester (${conectadas}/${limiteTesters}); o lote pede ${otpsValidas.length}.` }, { status: 409 });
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

  // 09/12 (item A): regras do lote vêm de lib/vps/criar-lote.ts (as mesmas da rota de compatibilidade
  // /api/vps/contas). Estado lido de cada VPS; uso de proxy, redes e identidades valem entre todas.
  let problemas: ProblemaProxy[] = [];
  try {
    const estados = await Promise.all(vps.map((a) => carregarEstadoVps(admin, { userId: user.id, agentId: a.id, instances: a.instances })));
    const uso = unirEmUso(estados);
    const identidades = estados.flatMap((e) => e.identidades);

    // Teste de vida + em uso + proxy_ip_uso (7 dias) + IP repetido no batch.
    const resultados = await testarProxies(proxies.map((p) => p.url));
    const escolha = await escolherProxies(admin, { candidatas: proxies, resultados, emUso: uso.emUso, quantidade: otpsValidas.length });
    problemas = escolha.problemas;
    if (escolha.escolhidas.length === 0) {
      const diagnostico = await diagnosticar(resultados, proxies[0], "").catch(() => null);
      return NextResponse.json({ error: `Nenhuma proxy passou no teste.${diagnostico ? ` ${diagnostico}` : ""}`, problemas }, { status: 409 });
    }
    if (escolha.escolhidas.length < otpsValidas.length) {
      return NextResponse.json({ error: `Só ${escolha.escolhidas.length} de ${otpsValidas.length} proxies passaram: nada foi enviado.`, problemas }, { status: 409 });
    }
    const vivas = escolha.escolhidas.map((e) => e.p);
    const quantidade = otpsValidas.length;
    const avisos = conferirProxiesEmUso(vivas, uso);

    // Um /24 novo para o lote, acima das redes de todas as VPSs.
    const redeDoLote = proximaRede(estados.flatMap((e) => e.redes.map((r) => r.rede)));

    // @ não repete nenhum já gravado pelo usuário nem outro do lote.
    const { data: labels } = await admin.from("emulator_jobs").select("label").eq("user_id", user.id);
    const usados = new Set(((labels ?? []) as Array<{ label: string | null }>).map((l) => l.label ?? "").filter(Boolean));

    // Reparte em rodízio entre as VPSs; o índice sai acima de tudo o que aquela VPS já tem e fica reservado.
    const plano = vivas.map((proxy, i) => {
      const k = i % vps.length;
      const estado = estados[k];
      const [index] = proximosIndices(estado.ocupados, 1);
      estado.ocupados.push(index);
      const device = gerarDeviceIsolado({ perfil: "aleatorio", pais: proxy.pais ?? "BR", index, rede: redeDoLote, paresEmUso: estado.paresEmUso, identidades });
      return { agente: vps[k], proxy, device };
    });

    const loteId = randomUUID();
    const now = new Date().toISOString();
    const criados: string[] = [];
    for (let i = 0; i < quantidade; i++) {
      const { agente, proxy, device } = plano[i];
      const cap = parseCapacidade(agente.capacidade);
      const otp = otpsValidas[i];
      const pessoa = gerarPessoa({ usados });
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
      // Job + vps_devices juntos: falha no device apaga o job e ele não entra na contagem.
      const gravado = await gravarContaComDevice(admin, {
        userId: user.id,
        device,
        job: {
          user_id: user.id,
          agent_id: agente.id,
          kind: "nova-conta",
          label: pessoa.usuario,
          template_index: 0,
          lote_id: loteId,
          versao_ig: input.versaoIg,
          input_enc: encrypt(JSON.stringify(input)),
          created_at: now,
        },
      });
      if ("erro" in gravado) {
        await registrarIpsUsados(admin, { userId: user.id, proxies: vivas.slice(0, criados.length), testeDe: escolha.testeDe, agora: now });
        return NextResponse.json({ error: gravado.schema ? SQL_FALTA : gravado.erro, loteId, enviadas: criados.length, criados, problemas }, { status: gravado.schema ? 503 : 500 });
      }
      criados.push(gravado.id);
    }

    await registrarIpsUsados(admin, { userId: user.id, proxies: vivas, testeDe: escolha.testeDe, agora: now });
    return NextResponse.json({ loteId, enviadas: criados.length, criados, problemas, avisos });
  } catch (e) {
    if (e instanceof ErroDeLote) return NextResponse.json({ error: e.message, problemas, ...e.extra }, { status: e.status });
    if (e instanceof Error && /rede \/24/.test(e.message)) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
