import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import { parseInstances } from "@/lib/emulador/payload";
import { chaveProxy, hostPortaDaChave, proxiesEmUso } from "@/lib/vps/jobs";
import { proxyChaveDe, proxyHostDe, redeDe } from "@/lib/vps/load";
import { colisaoDeIdentidade, novoDevice } from "@/lib/vps/device";
import { entraNoLote, type ResultadoProxy } from "@/lib/vps/testar-proxy";
import type { ProxyLida } from "@/lib/vps/input";
import type { DevicePerfil, VpsDeviceSpec } from "@/lib/vps/types";

/**
 * Regras de lote compartilhadas (09/12, item A): uma fonte só para
 * `/api/producao/lote` (única rota de lote da aba Produção) e
 * `/api/vps/contas` (compatibilidade). Nenhuma das duas reimplementa:
 *
 * - proxy em uso por conta viva (`proxiesEmUso`, chave host:porta:usuário) e
 *   mesma host:porta com outro usuário (`hostPortaDaChave`, só aviso);
 * - IP de saída já usado nos últimos 7 dias (`proxy_ip_uso`);
 * - dois IPs de saída iguais no mesmo lote;
 * - índices acima de tudo o que a VPS já tem (`proximosIndices` sobre `ocupados`);
 * - pares modelo+build em uso por container ligado (`paresEmUso`);
 * - colisão de MAC/IP contra devices e contas existentes (`colisaoDeIdentidade`);
 * - job e `vps_devices` gravados juntos: falha no device apaga o job.
 */

export const IP_USO_DIAS = 7;

export interface EstadoVps {
  agentId: string;
  /** chave host:porta:usuário → @ da conta viva que usa. */
  emUso: Map<string, string>;
  /** host:porta → @ da conta viva que usa (outro usuário só avisa). */
  hostsEmUso: Map<string, string>;
  /** Redes /24 das contas desta VPS (para escolher a do lote). */
  redes: Array<{ ip: string; rede: number; container: string }>;
  /** MACs (vps_devices do usuário) e IPs (contas da VPS) já tomados. */
  identidades: Array<{ mac?: string | null; ip?: string | null; container?: string | null }>;
  /** Índices já usados: containers, jobs ativos, devices e qualquer job da VPS. */
  ocupados: number[];
  /** Pares `modelo|build` de containers ligados (job na fila ou rodando). */
  paresEmUso: Set<string>;
}

export class ErroDeLote extends Error {
  constructor(message: string, readonly status: number, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

type Admin = SupabaseClient;

/** Lê do banco tudo o que as regras precisam saber sobre uma VPS. */
export async function carregarEstadoVps(admin: Admin, { userId, agentId, instances }: { userId: string; agentId: string; instances: unknown }): Promise<EstadoVps> {
  const { data: ativos, error: ativosErr } = await admin.from("emulator_jobs").select("id, instance_index").eq("agent_id", agentId).in("status", ["queued", "running"]);
  if (ativosErr && !isMissingSchemaError(ativosErr)) throw new ErroDeLote(ativosErr.message, 500);
  const ativosLista = (ativos ?? []) as Array<{ id: string; instance_index: number | null }>;

  const { data: existentes } = await admin.from("emulator_jobs").select("id, status, error, label, input_enc, instance_index").eq("agent_id", agentId);
  const lista = (existentes ?? []) as Array<{ status: "queued" | "running" | "done" | "error"; error: string | null; label: string | null; input_enc: string; instance_index: number | null }>;
  const vivos = lista.map((j) => ({ status: j.status, error: j.error, label: j.label, proxyHost: proxyChaveDe(j.input_enc) ?? proxyHostDe(j.input_enc) }));
  const emUso = proxiesEmUso(vivos);
  const hostsEmUso = proxiesEmUso(vivos.map((v) => ({ ...v, proxyHost: v.proxyHost ? hostPortaDaChave(v.proxyHost) : null })));

  const { data: devicesAntigos } = await admin.from("vps_devices").select("container, mac").eq("user_id", userId);
  const devs = (devicesAntigos ?? []) as Array<{ container: string; mac: string | null }>;

  const ocupados: number[] = [
    ...parseInstances(instances).map((i) => i.index),
    ...ativosLista.map((j) => j.instance_index ?? 0),
    ...devs.map((d) => Number(/^ig-(\d+)$/.exec(d.container)?.[1] ?? 0)),
    ...lista.flatMap((j) => (j.instance_index != null ? [j.instance_index] : [])),
  ];

  const redes = lista.map((j) => redeDe(j.input_enc)).filter((r): r is NonNullable<typeof r> => r !== null);
  const identidades: EstadoVps["identidades"] = [...devs.map((d) => ({ mac: d.mac, container: d.container })), ...redes.map((r) => ({ ip: r.ip, container: r.container }))];

  const paresEmUso = new Set<string>();
  const idsAtivos = ativosLista.map((j) => j.id);
  if (idsAtivos.length > 0) {
    const { data: devLigados } = await admin.from("vps_devices").select("model, fingerprint").in("job_id", idsAtivos);
    for (const d of (devLigados ?? []) as Array<{ model: string; fingerprint: string }>) {
      const build = /:\d+\/([^/]+)\//.exec(d.fingerprint)?.[1];
      if (build) paresEmUso.add(`${d.model}|${build}`);
    }
  }

  return { agentId, emUso, hostsEmUso, redes, identidades, ocupados, paresEmUso };
}

/** Junta o uso de proxy de várias VPSs (o lote de produção reparte entre todas). */
export function unirEmUso(estados: ReadonlyArray<EstadoVps>): { emUso: Map<string, string>; hostsEmUso: Map<string, string> } {
  const emUso = new Map<string, string>();
  const hostsEmUso = new Map<string, string>();
  for (const e of estados) {
    for (const [k, v] of e.emUso) if (!emUso.has(k)) emUso.set(k, v);
    for (const [k, v] of e.hostsEmUso) if (!hostsEmUso.has(k)) hostsEmUso.set(k, v);
  }
  return { emUso, hostsEmUso };
}

export interface ProblemaProxy {
  linha: number;
  hostPorta: string;
  estado: string;
  motivo: string;
  sessao?: string;
}

/**
 * Escolhe as proxies do lote a partir do teste de vida: tira as em uso, as
 * mortas e as de IP de saída usado nos últimos 7 dias (`proxy_ip_uso`); recusa
 * o lote se duas escolhidas saírem pelo mesmo IP.
 */
export async function escolherProxies(
  admin: Admin,
  {
    candidatas,
    resultados,
    emUso,
    quantidade,
    sufixo = "",
    agora = Date.now(),
  }: { candidatas: ReadonlyArray<ProxyLida>; resultados: ReadonlyArray<ResultadoProxy>; emUso: ReadonlyMap<string, string>; quantidade: number; sufixo?: string; agora?: number }
): Promise<{ escolhidas: Array<{ p: ProxyLida; linha: number }>; problemas: ProblemaProxy[]; testeDe: Map<string, ResultadoProxy> }> {
  const ipsVivos = [...new Set(candidatas.flatMap((_, i) => (entraNoLote(resultados[i].estado) && resultados[i].ip ? [resultados[i].ip as string] : [])))];
  const ipUsadoEm = new Map<string, string>();
  if (ipsVivos.length) {
    const desde = new Date(agora - IP_USO_DIAS * 86400000).toISOString();
    const { data: ipsJaUsados } = await admin.from("proxy_ip_uso").select("ip_saida, criado_at").in("ip_saida", ipsVivos).gte("criado_at", desde).order("criado_at", { ascending: false });
    for (const row of (ipsJaUsados ?? []) as Array<{ ip_saida: string; criado_at: string }>) {
      if (!ipUsadoEm.has(row.ip_saida)) ipUsadoEm.set(row.ip_saida, row.criado_at.slice(0, 10));
    }
  }

  const problemas: ProblemaProxy[] = [];
  const escolhidas: Array<{ p: ProxyLida; linha: number }> = [];
  const testeDe = new Map<string, ResultadoProxy>();
  candidatas.forEach((p, i) => {
    const hostPorta = `${p.host}:${p.porta}`;
    const linha = sufixo ? (p.linhaBase ?? 1) : i + 1;
    const sessao = p.sessao ? { sessao: p.sessao } : {};
    const dono = emUso.get(chaveProxy(p));
    if (dono) {
      problemas.push({ linha, hostPorta, estado: "em-uso", motivo: `já está em uso pela conta @${dono}`, ...sessao });
      return;
    }
    const r = resultados[i];
    testeDe.set(p.url, r);
    if (!entraNoLote(r.estado)) {
      // Reserva que morreu sem ser necessária não vira problema: só as sessões que ocupariam uma conta.
      if (!sufixo || escolhidas.length < quantidade) problemas.push({ linha, hostPorta, estado: r.estado, motivo: r.motivo, ...sessao });
      return;
    }
    const dataUso = r.ip ? ipUsadoEm.get(r.ip) : undefined;
    if (dataUso) {
      if (!sufixo || escolhidas.length < quantidade) problemas.push({ linha, hostPorta, estado: "ip-repetido", motivo: `IP de saída já usado em ${dataUso}`, ...sessao });
      return;
    }
    if (escolhidas.length < quantidade) escolhidas.push({ p, linha });
  });

  // Dois IPs de saída iguais no batch = mesma sessão em duas contas: o lote inteiro não entra.
  const ipsDoBatch = new Map<string, string>();
  for (const { p } of escolhidas) {
    const ip = testeDe.get(p.url)?.ip;
    if (!ip) continue;
    const anterior = ipsDoBatch.get(ip);
    if (anterior) throw new ErroDeLote(`Duas contas com o mesmo IP de saída (${ip}): ${anterior} e ${p.host}:${p.porta}.`, 409, { problemas });
    ipsDoBatch.set(ip, `${p.host}:${p.porta}`);
  }
  return { escolhidas, problemas, testeDe };
}

/** Última barreira antes de gravar: proxy em uso bloqueia; mesma host:porta com outro usuário só avisa. */
export function conferirProxiesEmUso(proxies: ReadonlyArray<ProxyLida>, { emUso, hostsEmUso }: { emUso: ReadonlyMap<string, string>; hostsEmUso: ReadonlyMap<string, string> }): string[] {
  const avisos: string[] = [];
  for (const p of proxies) {
    const hp = `${p.host}:${p.porta}`;
    const dono = emUso.get(chaveProxy(p));
    if (dono !== undefined) throw new ErroDeLote(`A proxy ${hp} com o usuário ${p.usuario} já está em uso pela conta @${dono}.`, 409);
    if (hostsEmUso.has(hp)) avisos.push(`A proxy ${hp} já é usada pela conta @${hostsEmUso.get(hp)} com outro usuário: segue.`);
  }
  return avisos;
}

/** Device novo com par modelo+build livre, conferido contra as identidades já tomadas (e reservado nelas). */
export function gerarDeviceIsolado({
  perfil,
  pais,
  index,
  rede,
  paresEmUso,
  identidades,
}: {
  perfil: DevicePerfil;
  pais: string;
  index: number;
  rede: number;
  paresEmUso: ReadonlySet<string>;
  identidades: EstadoVps["identidades"];
}): VpsDeviceSpec {
  const device = novoDevice(perfil, pais, index, rede, paresEmUso);
  const batida = colisaoDeIdentidade(device, identidades);
  if (batida) throw new ErroDeLote(`Isolamento: ${batida}. Nada foi enviado; tente de novo.`, 409);
  identidades.push({ mac: device.mac, ip: device.ip, container: device.container });
  return device;
}

/** Linha de vps_devices com todos os campos do device (mesmo formato desde a aba Contas VPS). */
export function linhaDoDevice(userId: string, jobId: string, device: VpsDeviceSpec) {
  return {
    user_id: userId,
    job_id: jobId,
    android_id: device.androidId,
    serial: device.serial,
    mac: device.mac,
    model: device.model,
    manufacturer: device.manufacturer,
    fingerprint: device.fingerprint,
    resolucao: device.resolucao,
    timezone: device.timezone,
    locale: device.locale,
    container: device.container,
    volume: device.volume,
  };
}

export type ResultadoGravacao = { id: string } | { erro: string; schema: boolean };

/**
 * Grava o job e a linha de vps_devices. Falha no device apaga o job: nunca
 * fica job sem device (o agente não acharia a identidade do aparelho).
 */
export async function gravarContaComDevice(admin: Admin, { userId, job, device }: { userId: string; job: Record<string, unknown>; device: VpsDeviceSpec }): Promise<ResultadoGravacao> {
  const { data, error } = await admin.from("emulator_jobs").insert(job).select("id").single();
  if (error || !data) return { erro: error?.message ?? "insert do job sem id", schema: isMissingSchemaError(error) };
  const id = (data as { id: string }).id;
  const { error: devErr } = await admin.from("vps_devices").insert(linhaDoDevice(userId, id, device));
  if (devErr) {
    await admin.from("emulator_jobs").delete().eq("id", id);
    return { erro: devErr.message, schema: isMissingSchemaError(devErr) };
  }
  return { id };
}

/** IP de saída de cada proxy gravada vai para proxy_ip_uso (base da regra dos 7 dias). */
export async function registrarIpsUsados(admin: Admin, { userId, proxies, testeDe, agora }: { userId: string; proxies: ReadonlyArray<ProxyLida>; testeDe: ReadonlyMap<string, ResultadoProxy>; agora: string }): Promise<void> {
  const registros = proxies.flatMap((p) => {
    const ip = testeDe.get(p.url)?.ip;
    return ip ? [{ host: p.host, porta: p.porta, ip_saida: ip, user_id: userId, criado_at: agora }] : [];
  });
  if (!registros.length) return;
  const { error } = await admin.from("proxy_ip_uso").insert(registros);
  if (error && !isMissingSchemaError(error)) console.error("proxy_ip_uso insert:", error.message);
}
