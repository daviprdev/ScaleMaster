import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { encrypt } from "@/lib/encrypt";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { parseFotosPerfil, parseLoteInput, parseProxies, type ProxyLida } from "@/lib/vps/input";
import { diagnosticar, testarProxies, type ResultadoProxy } from "@/lib/vps/testar-proxy";
import { listarMidias, pastaMidias } from "@/lib/vps/midias";
import { decidirRam, parseCapacidade } from "@/lib/vps/jobs";
import { ramDoAgente } from "@/lib/vps/ram";
import { proximaRede, proximosIndices } from "@/lib/vps/device";
import { gerarPessoa } from "@/lib/vps/pessoa";
import { FALTA_SQL_PASTAS, normalizarPasta } from "@/lib/vps/pastas";
import {
  ErroDeLote,
  carregarEstadoVps,
  conferirProxiesEmUso,
  escolherProxies,
  gerarDeviceIsolado,
  gravarContaComDevice,
  registrarIpsUsados,
  type ProblemaProxy,
} from "@/lib/vps/criar-lote";
import type { VpsContaInput } from "@/lib/vps/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SQL_FALTA = "Falta aplicar o SQL supabase/vps_contas.sql no Supabase.";

// POST — compatibilidade (09/12, item A): lote manual numa VPS (diálogo LoteDialog
// da aba Produção). As regras do lote (proxy em uso, proxy_ip_uso 7 dias, IP
// repetido no batch, índices, pares modelo+build, colisão de identidade, job +
// vps_devices juntos) vêm todas de lib/vps/criar-lote.ts, a mesma lib da rota
// única /api/producao/lote. Aqui só fica o que é deste formulário (códigos/contas
// coladas, fotos da pasta Foto Perfil, pasta, sessões de proxy).
export async function POST(req: NextRequest) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ error: "Supabase não configurado" }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 });
  }
  const agentId = body && typeof body === "object" ? String((body as Record<string, unknown>).agentId ?? "") : "";
  if (!agentId) return NextResponse.json({ error: "VPS não informada." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: agent, error: agentErr } = await admin
    .from("emulator_agents")
    .select("id, kind, instances, capacidade")
    .eq("id", agentId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (isMissingSchemaError(agentErr)) return NextResponse.json({ error: SQL_FALTA }, { status: 503 });
  if (agentErr) return NextResponse.json({ error: agentErr.message }, { status: 500 });
  if (!agent || agent.kind !== "vps") return NextResponse.json({ error: "VPS não encontrada." }, { status: 404 });

  const capacidade = parseCapacidade(agent.capacidade);
  const parsed = parseLoteInput(body, capacidade.versoesIg);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const lote = parsed.value;
  // Fotos de perfil marcadas no lote (mínimo 2, da pasta Foto Perfil): cada conta recebe uma, sorteada.
  const fotos = parseFotosPerfil((body as Record<string, unknown>).fotosPerfil, listarMidias(pastaMidias()).map((m) => m.path));
  if ("error" in fotos) return NextResponse.json({ error: fotos.error }, { status: 400 });
  // Pasta escolhida ou criada no diálogo; vazia = sem pasta (a coluna nem vai no insert: funciona sem o SQL das pastas).
  const pasta = normalizarPasta((body as Record<string, unknown>).pasta);

  // decisão (08/11): o lote entra na fila; maxLigadas/maxCadastro valem na VPS (semáforos do supervisor).
  // Só recusa se a VPS não comporta nenhum container.
  if (capacidade.maxLigadas < 1) {
    return NextResponse.json({ error: "A VPS não comporta nenhum container ligado (capacidade zero)." }, { status: 409 });
  }
  // RAM livre lida do host agora: precisa de maxLigadas × 1600 MB. HOST_TESTE=1 no agente vira aviso.
  const ram = ramDoAgente(capacidade);
  const decisaoRam = decidirRam(ram?.bloqueio ?? null, capacidade.hostTeste);
  if (decisaoRam.bloqueio) return NextResponse.json({ error: decisaoRam.bloqueio, ramLivreMb: ram?.livreMb ?? null }, { status: 409 });

  let problemas: ProblemaProxy[] = [];
  try {
    const estado = await carregarEstadoVps(admin, { userId: user.id, agentId: agent.id, instances: agent.instances });

    // Teste de vida só no formulário de códigos (gerarPessoa); a API antiga (conta[]) segue sem teste.
    let proxiesDoLote: ProxyLida[] = lote.proxies;
    let linhasUsadas: number[] = lote.proxies.map((_, i) => i + 1);
    let testeDe = new Map<string, ResultadoProxy>();
    if (lote.gerarPessoa) {
      const resultados = await testarProxies(lote.proxiesTodas.map((p) => p.url));
      const escolha = await escolherProxies(admin, { candidatas: lote.proxiesTodas, resultados, emUso: estado.emUso, quantidade: lote.quantidade, sufixo: lote.sufixo });
      problemas = escolha.problemas;
      testeDe = escolha.testeDe;
      if (escolha.escolhidas.length === 0) {
        const base = parseProxies((body as Record<string, unknown>).proxies, { tipo: lote.tipo, dedupe: false });
        const diagnostico = "value" in base && base.value[0] ? await diagnosticar(resultados, base.value[0], lote.sufixo).catch(() => null) : null;
        return NextResponse.json({ error: `Nenhuma proxy passou no teste: nada foi enviado.${diagnostico ? ` ${diagnostico}` : " Veja o motivo de cada uma abaixo."}`, problemas }, { status: 409 });
      }
      proxiesDoLote = escolha.escolhidas.map((e) => e.p);
      linhasUsadas = escolha.escolhidas.map((e) => e.linha);
    }
    const quantidade = Math.min(proxiesDoLote.length, lote.quantidade);
    const contasDoLote = lote.contas.slice(0, quantidade);
    const avisosProxy = lote.gerarPessoa
      ? [
          ...((parseProxies(proxiesDoLote.map((p) => p.url)) as { avisos?: string[] }).avisos ?? []),
          ...proxiesDoLote.filter((p) => testeDe.get(p.url)?.rotacao).map((p) => `Sessão ${p.sessao ?? `${p.host}:${p.porta}`}: ${testeDe.get(p.url)?.aviso ?? "rotação detectada, sessão não fixa"}.`),
        ]
      : lote.avisos;
    const avisos = [...(decisaoRam.aviso ? [decisaoRam.aviso] : []), ...avisosProxy, ...conferirProxiesEmUso(proxiesDoLote.slice(0, quantidade), estado)];

    const indices = proximosIndices(estado.ocupados, quantidade);

    // Nome, @, senha e nascimento gerados aqui (lib/vps/pessoa.ts); o @ não repete nenhum já gravado nem outro do lote.
    const { data: labels } = await admin.from("emulator_jobs").select("label").eq("user_id", user.id);
    const usados = new Set(((labels ?? []) as Array<{ label: string | null }>).map((l) => l.label ?? "").filter(Boolean));

    // Um /24 novo para o lote; colisão de MAC/IP aborta o envio inteiro antes de gravar qualquer conta.
    const redeDoLote = proximaRede(estado.redes.map((r) => r.rede));
    const devices = proxiesDoLote.slice(0, quantidade).map((proxy, i) =>
      gerarDeviceIsolado({ perfil: lote.perfil, pais: proxy.pais ?? lote.pais, index: indices[i], rede: redeDoLote, paresEmUso: estado.paresEmUso, identidades: estado.identidades })
    );

    const loteId = randomUUID();
    const now = new Date().toISOString();
    const criados: string[] = [];
    for (let i = 0; i < quantidade; i++) {
      const bruta = contasDoLote[i];
      const pessoa = lote.gerarPessoa ? gerarPessoa({ usados }) : null;
      const conta = pessoa ? { ...bruta, senhaIg: pessoa.senha, nome: pessoa.nome, usuario: pessoa.usuario, nascimento: pessoa.nascimento } : bruta;
      const proxy = proxiesDoLote[i];
      const device = devices[i];
      const input: VpsContaInput = {
        proxy: proxy.url,
        pais: device.pais,
        versaoIg: lote.versaoIg,
        perfil: lote.perfil,
        provedorEmail: conta.provedorEmail,
        ...(conta.provedorEmail === "portal" ? { portalLink: conta.email, portalCodigo: conta.senhaEmail } : {}),
        // portal: conta.email = link do painel, imap.senha = código de resgate (mesmos campos, ver lib/vps/types.ts).
        conta: { email: conta.email, senha: conta.senhaIg, nome: conta.nome, usuario: conta.usuario, nascimento: conta.nascimento },
        imap: { host: conta.imapHost, porta: conta.imapPorta, usuario: conta.email, senha: conta.senhaEmail },
        device,
        fotoPerfil: fotos.value[Math.floor(Math.random() * fotos.value.length)],
        // Pós-criação (06/12): bio e story do lote, aplicados pelo agente depois do perfil. Vazios = nada a fazer.
        posCriacao: {
          bio: lote.posCriacao.bio,
          legendaSticker: lote.posCriacao.legendaSticker,
          legendaDestaque: lote.posCriacao.legendaDestaque,
          linkStory: lote.posCriacao.linkStory,
        },
        // Sessão exclusiva desta conta (já no usuário da proxy) e o IP/país de saída do teste (bloco Isolamento).
        ...(proxy.sessao
          ? {
              sessao: {
                id: proxy.sessao,
                sufixo: lote.sufixo,
                ip: testeDe.get(proxy.url)?.ip ?? null,
                pais: testeDe.get(proxy.url)?.pais ?? null,
                rotacao: !!testeDe.get(proxy.url)?.rotacao,
                testadaEm: now,
              },
            }
          : {}),
      };
      const gravado = await gravarContaComDevice(admin, {
        userId: user.id,
        device,
        job: {
          user_id: user.id,
          agent_id: agent.id,
          kind: "nova-conta",
          label: conta.usuario || (conta.provedorEmail === "portal" ? conta.nome : conta.email),
          template_index: 0,
          lote_id: loteId,
          versao_ig: lote.versaoIg,
          input_enc: encrypt(JSON.stringify(input)),
          created_at: now,
          ...(pasta ? { pasta } : {}),
        },
      });
      if ("erro" in gravado) {
        if (gravado.schema) return NextResponse.json({ error: pasta ? FALTA_SQL_PASTAS : SQL_FALTA, criados }, { status: 503 });
        return NextResponse.json({ error: gravado.erro, criados }, { status: 500 });
      }
      criados.push(gravado.id);
    }

    if (lote.gerarPessoa) await registrarIpsUsados(admin, { userId: user.id, proxies: proxiesDoLote.slice(0, quantidade), testeDe, agora: now });

    // enviadas = as primeiras N linhas de código; linhasUsadas = linhas da caixa de proxies que entraram (o diálogo tira da lista).
    // modoSessao: a caixa de proxies (credenciais base) fica como está; saem as sessões usadas (queimadas).
    const sessoesUsadas = proxiesDoLote.slice(0, quantidade).map((p) => p.sessao).filter((x): x is string => !!x);
    return NextResponse.json({ loteId, ids: criados, avisos, problemas, enviadas: quantidade, codigosSobrando: lote.quantidade - quantidade, linhasUsadas, modoSessao: !!lote.sufixo, sessoesUsadas });
  } catch (e) {
    if (e instanceof ErroDeLote) return NextResponse.json({ error: e.message, problemas, ...e.extra }, { status: e.status });
    if (e instanceof Error && /rede \/24/.test(e.message)) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
