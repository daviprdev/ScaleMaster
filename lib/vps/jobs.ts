import { ALERTA_CAPTCHA, ALERTA_ROBO, ALERTA_TELEFONE, ALERTA_USUARIO, CODIGO_VENCIDO, MAX_JOB_UPDATES, ehDescarte, type EmulatorJob, type JobStep } from "@/lib/emulador/jobs";
import type { DecisaoRam, ProcessoRss, VpsCapacidade, VpsJob } from "./types";
export type { RamHost } from "./types";

/**
 * Fila da aba Contas VPS: etapas, avisos, ligação conta ↔ container e a
 * identidade de aparelho que o servidor gera para cada conta. O lado da VPS
 * fica em agente-vps/fluxos/nova-conta.mjs (mesmas chaves de etapa).
 */

/**
 * NOVA_CONTA — 26 etapas, nesta ordem (uma só porta: criar + estruturar + conectar).
 * O agente da VPS executa cada chave em agente-vps/fluxos/nova-conta.mjs; etapas
 * ainda não reportadas natívamente (perfil composto, pós) são derivadas pelo mapa
 * AGENTE_PARA_SPEC abaixo, para a barra de progresso casar hoje e no dia da
 * separação total no agente. aquecer, sessao, fechar permanecem como estão.
 */
export const VPS_FLUXO: ReadonlyArray<{ key: string; label: string }> = [
  { key: "copiar", label: "Criar o container a partir da imagem base" },
  { key: "ids", label: "Android ID, serial e MAC" },
  { key: "fingerprint", label: "Aplicar o perfil do aparelho" },
  { key: "geo", label: "Validar a proxy e o país" },
  { key: "nome", label: "Dar o nome da conta ao container" },
  { key: "abrir", label: "Ligar o container (props, ABI, kill switch)" },
  { key: "instagram", label: "Instalar o Instagram (APK pinado)" },
  { key: "rede", label: "Subir a proxy no container (sidecar, netns)" },
  { key: "limpar", label: "Preparar o Instagram para o cadastro" },
  { key: "email", label: "Conferir a caixa de e-mail" },
  { key: "cadastro", label: "Criar a conta no Instagram" },
  { key: "convite", label: "Convite de testador (Meta, operador)" },
  { key: "aceitar", label: "Aceitar o convite dentro do Instagram" },
  { key: "foto", label: "Trocar a foto de perfil (pool)" },
  { key: "bio", label: "Preencher a bio (pool)" },
  { key: "story", label: "Postar o story com o sticker (pool)" },
  { key: "destacar", label: "Destacar o story (pool)" },
  { key: "abrirPerfil", label: "Abrir o perfil pelo deep link" },
  { key: "abrirDestaque", label: "Abrir o destaque do app" },
  { key: "tocarLink", label: "Tocar no sticker do destaque" },
  { key: "profissional", label: "Virar conta profissional (se oferecido)" },
  { key: "permitir", label: "Tocar em Permitir/Autorizar" },
  { key: "confirmar", label: "Confirmar a conexão (ou @ divergente)" },
  { key: "aquecer", label: "Aquecer a sessão" },
  { key: "sessao", label: "Exportar a sessão" },
  { key: "fechar", label: "Desligar o container" },
];

/**
 * Mapa de compatibilidade: agente velho (15 chaves) → sub-itens da lista de 26.
 * A partir de 09/12 o agente reporta as 26 chaves do spec diretamente, então a
 * identidade vale para essas. As chaves "perfil" e "pos" do agente antigo são
 * mapeadas para os sub-itens reais do spec; os jobs novos usam `abrirPerfil`,
 * `abrirDestaque` e `tocarLink` para não colidirem com a entrada "perfil" do
 * agente antigo (foto + abrirPerfil).
 */
export const AGENTE_PARA_SPEC: Readonly<Record<string, readonly string[]>> = {
  // compat com jobs antigos (as chaves reais em emulator_jobs.steps são "perfil" e "pos"):
  perfil: ["foto", "abrirPerfil"],
  pos: ["bio", "story", "destacar"],
  // identidade do spec (não indexada mas mantém intenção: qualquer chave
  // desconhecida em expandirEtapasFeitas mapeia para si mesma).
};

/** Automação do agente da VPS que roda scripts/vps/golden.sh (agente-vps/tarefas/); pedida por POST /api/vps/imagem. */
export const TAREFA_GOLDEN = "rebuild-imagem";

export const VPS_FLUXO_KEYS: ReadonlyArray<string> = VPS_FLUXO.map((s) => s.key);

/** Proxy que não respondeu (ou país errado) na validação: a conta para e fica pausada. */
export const PROXY_MORTA = "PROXY_MORTA: a proxy não respondeu ou é de outro país";

const ALERTAS: ReadonlySet<string> = new Set([ALERTA_TELEFONE, ALERTA_CAPTCHA, ALERTA_ROBO, ALERTA_USUARIO, CODIGO_VENCIDO, PROXY_MORTA]);

/** Conta descartada (captcha ou @ recusado 5 vezes): container e volume já apagados; só "Tentar de novo". */
export function ehDescartada(job: Pick<EmulatorJob, "status" | "error">): boolean {
  return job.status === "error" && ehDescarte(job.error);
}

/**
 * Proxies (host:porta) ainda ocupadas por contas da VPS: tudo que não foi
 * descartado. Conta descartada libera a proxy para um lote novo ou para o
 * "Tentar de novo".
 */
export function proxiesEmUso(jobs: ReadonlyArray<Pick<EmulatorJob, "status" | "error" | "label"> & { proxyHost: string | null }>): Map<string, string> {
  const uso = new Map<string, string>();
  for (const j of jobs) {
    if (!j.proxyHost || ehDescartada(j)) continue;
    if (!uso.has(j.proxyHost)) uso.set(j.proxyHost, j.label ?? "");
  }
  return uso;
}

export function ehAlertaVps(error: string | null | undefined): error is string {
  return !!error && ALERTAS.has(error);
}

export function ehProxyMorta(error: string | null | undefined): boolean {
  return !!error && error.startsWith("PROXY_MORTA");
}

/**
 * Expande as chaves que o agente reportou para as chaves da lista oficial (26
 * itens): o agente velho marca "perfil" composto e o servidor mostra como
 * foto + perfil na barra. Chaves do agente novo caem em si mesmas.
 */
export function expandirEtapasFeitas(feitas: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const chave of feitas) for (const alvo of AGENTE_PARA_SPEC[chave] ?? [chave]) out.add(alvo);
  return out;
}

/** Chave do agente (15) → primeira chave do spec (26) para a tela mostrar o rótulo certo. */
export function etapaDoSpec(chave: string): string {
  return AGENTE_PARA_SPEC[chave]?.[0] ?? chave;
}

/** Índice da etapa em andamento (ou da última concluída) e o percentual para a barra. */
export function progresso(job: Pick<EmulatorJob, "steps" | "status">): { etapa: string | null; label: string; pct: number } {
  const feitas = expandirEtapasFeitas(job.steps.filter((s) => s.status === "done").map((s) => s.key));
  const atual = job.steps.find((s) => s.status === "running") ?? job.steps.find((s) => s.status === "error") ?? null;
  const total = VPS_FLUXO.length;
  const concluidas = VPS_FLUXO.filter((s) => feitas.has(s.key)).length;
  if (job.status === "done") return { etapa: null, label: "Conta criada", pct: 100 };
  const chaveSpec = atual ? etapaDoSpec(atual.key) : null;
  const def = chaveSpec ? VPS_FLUXO.find((s) => s.key === chaveSpec) : null;
  const pct = Math.round((concluidas / total) * 100);
  return { etapa: chaveSpec, label: def?.label ?? (job.status === "queued" ? "Na fila" : "Parou"), pct };
}

/**
 * Status derivado para a UI (H): queued/running passam; done vira "criada" só
 * depois do confirmar (o agente marca done no fim do fluxo, o que inclui o
 * confirmar, então done => criada); error com PROXY_MORTA ou SESSAO_PERDIDA
 * vira "caiu" (container preservado, Continuar funciona); error com descarte
 * vira "descartada" (container e volume apagados).
 */
export type StatusVisual = "queued" | "running" | "criada" | "caiu" | "error" | "descartada";

export function statusVisual(job: Pick<EmulatorJob, "status" | "error">): StatusVisual {
  if (job.status === "done") return "criada";
  if (job.status === "error") {
    if (ehDescarte(job.error)) return "descartada";
    if (ehProxyMorta(job.error) || job.error === "SESSAO_PERDIDA") return "caiu";
    return "error";
  }
  return job.status;
}

/**
 * A conta mais nova de cada container de uma VPS (`jobs` vem da mais nova
 * para a mais velha). Liga pelo nome que a etapa "nome" deu ao container
 * (o índice pode ser reaproveitado depois de excluir).
 */
export function linkedJobs(
  jobs: readonly VpsJob[],
  agentId: string,
  instances: ReadonlyArray<{ index: number; name: string }>
): Map<number, VpsJob> {
  const out = new Map<number, VpsJob>();
  for (const job of jobs) {
    if (job.kind !== "nova-conta" || job.agentId !== agentId || job.instanceIndex === null) continue;
    const nome = job.steps.find((s) => s.key === "nome")?.message;
    const inst = instances.find((i) => i.index === job.instanceIndex);
    const ligada = nome ? inst?.name === nome : job.status === "queued" || job.status === "running";
    if (inst && ligada && !out.has(inst.index)) out.set(inst.index, job);
  }
  return out;
}

/** Containers de uma VPS com algo na fila ou rodando. */
export function busyInstances(jobs: readonly VpsJob[], agentId: string): Set<number> {
  const out = new Set<number>();
  for (const job of jobs) {
    if (job.agentId === agentId && job.instanceIndex !== null && (job.status === "queued" || job.status === "running")) {
      out.add(job.instanceIndex);
    }
  }
  return out;
}

/** Aviso em vermelho por container: proxy morta, telefone ou captcha. */
export function instanceAlerts(
  jobs: readonly VpsJob[],
  agentId: string,
  instances: ReadonlyArray<{ index: number; name: string }>
): Map<number, string> {
  const out = new Map<number, string>();
  for (const [index, job] of linkedJobs(jobs, agentId, instances)) {
    if (ehAlertaVps(job.error)) out.set(index, job.error);
  }
  return out;
}

/** Contas na fila ou rodando numa VPS (para a capacidade). */
export function activeCount(jobs: readonly VpsJob[], agentId: string): number {
  return jobs.filter((j) => j.agentId === agentId && (j.status === "queued" || j.status === "running")).length;
}

/** Capacidade com os limites de segurança quando a VPS ainda não informou. */
export function parseCapacidade(raw: unknown): VpsCapacidade {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const int = (v: unknown, min: number, max: number, padrao: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : padrao;
  const versoes = Array.isArray(r.versoesIg)
    ? r.versoesIg.filter((v): v is string => typeof v === "string" && /^[0-9][0-9A-Za-z.\-_]{0,30}$/.test(v)).slice(0, 20)
    : [];
  const maxLigadas = int(r.maxLigadas, 1, 200, 2);
  return {
    maxLigadas,
    // Nunca acima de maxLigadas: job rodando sem vaga de container só ficaria parado na VPS.
    maxCadastro: Math.min(int(r.maxCadastro, 1, MAX_JOB_UPDATES, 2), maxLigadas),
    vcpu: int(r.vcpu, 0, 1024, 0),
    ramTotalMb: int(r.ramTotalMb, 0, 1_000_000, 0),
    ramUsadaMb: int(r.ramUsadaMb, 0, 1_000_000, 0),
    ligadas: int(r.ligadas, 0, 200, 0),
    versoesIg: versoes,
    topRss: parseTopRss(r.topRss),
    hostTeste: r.hostTeste === true,
    ramDisponivelMb: typeof r.ramDisponivelMb === "number" && Number.isFinite(r.ramDisponivelMb) ? Math.max(0, Math.round(r.ramDisponivelMb)) : null,
    intervaloMinMs: typeof r.intervaloMinMs === "number" && Number.isFinite(r.intervaloMinMs) && r.intervaloMinMs > 0 ? Math.round(r.intervaloMinMs) : null,
  };
}

/** Lista dos maiores consumidores que o agente mandou: no máximo 5, valores saneados. */
export function parseTopRss(raw: unknown): ProcessoRss[] {
  if (!Array.isArray(raw)) return [];
  const out: ProcessoRss[] = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const rss = typeof r.rssMb === "number" && Number.isFinite(r.rssMb) ? Math.max(0, Math.round(r.rssMb)) : null;
    const nome = typeof r.nome === "string" ? r.nome.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 60) : "";
    if (rss === null || !nome) continue;
    const container = typeof r.container === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(r.container) ? r.container : null;
    out.push({ nome, rssMb: rss, container });
  }
  return out;
}

/** RAM livre mínima por container ligado para aceitar um lote. */
export const RAM_POR_CONTA_MB = 1600;
/** Abaixo disto o card do agente mostra a RAM livre em vermelho. */
export const RAM_ALERTA_MB = 2000;

/**
 * Lote só entra com RAM livre para `maxLigadas` containers de pé ao mesmo
 * tempo (`maxLigadas × 1600` MB). null = libera; senão o motivo, com o número.
 */
export function bloqueioPorRam(livreMb: number, maxLigadas: number): string | null {
  const contas = Math.max(1, Math.floor(maxLigadas));
  if (livreMb >= contas * RAM_POR_CONTA_MB) return null;
  return `RAM insuficiente: ${Math.max(0, Math.floor(livreMb))} MB livres para ${contas} ${contas === 1 ? "conta" : "contas"}`;
}

/** Host com menos de 4 vCPU roda um container por vez: o card do agente avisa. */
export const VCPU_HOST_PEQUENO = 4;
export const AVISO_HOST_PEQUENO = "host pequeno, 1 por vez";

export function hostPequeno(cap: Pick<VpsCapacidade, "vcpu">): boolean {
  return cap.vcpu > 0 && cap.vcpu < VCPU_HOST_PEQUENO;
}

export const AVISO_HOST_TESTE = "host de teste: envio liberado";

/**
 * Bloqueio de RAM de um agente: sem HOST_TESTE continua bloqueando; com ele
 * vira aviso amarelo com o mesmo número e "host de teste: envio liberado".
 */
export function decidirRam(bloqueio: string | null, hostTeste: boolean): DecisaoRam {
  if (!bloqueio) return { bloqueio: null, aviso: null };
  return hostTeste ? { bloqueio: null, aviso: `${bloqueio} · ${AVISO_HOST_TESTE}` } : { bloqueio, aviso: null };
}

/**
 * Chave de dedupe de proxy: host:porta:usuário. Mesmo usuário na mesma
 * host:porta é a mesma proxy (bloqueia); usuários diferentes na mesma
 * host:porta são proxies diferentes de um gateway (só avisa).
 */
export function chaveProxy(p: { host: string; porta: number | string; usuario: string }): string {
  return `${p.host.toLowerCase()}:${Number(p.porta)}:${p.usuario}`;
}

export function hostPortaDaChave(chave: string): string {
  return chave.split(":").slice(0, 2).join(":");
}

export interface Isolamento {
  ip: string | null;
  /** Sessão fixa da proxy (16/11) e o IP de saída lido no teste da importação. */
  sessao?: string | null;
  ipSaida?: string | null;
  rotacao?: boolean;
  mac: string | null;
  modelo: string | null;
  /** Par modelo + build (do fingerprint); repetido no lote = escudo vermelho. */
  modeloBuild?: string | null;
  serial: string | null;
  androidId: string | null;
}

/**
 * Bloco Isolamento do card: os valores da conta e se estão únicos no lote.
 * `doLote` = todas as contas do mesmo lote (a própria incluída). IP, MAC,
 * serial, Android ID e o par modelo + build têm que existir e não repetir.
 */
export function isolamentoUnico(conta: Isolamento, doLote: readonly Isolamento[]): boolean {
  return estadoIsolamento(conta, doLote) === "unico";
}

/**
 * Escudo do bloco Isolamento: "repetido" (vermelho) quando algum valor
 * conhecido aparece em outra conta do lote — inclusive o par modelo + build;
 * "neutro" quando falta algum (MAC desconhecido de container antigo, por
 * exemplo) — sem dado não dá para dizer que é único; "unico" (verde) quando
 * todos existem e não repetem.
 */
export function estadoIsolamento(conta: Isolamento, doLote: readonly Isolamento[]): "unico" | "repetido" | "neutro" {
  // decisão (16/11): o IP de saída do teste entra na conta — o escudo só fica verde quando ele também difere dos
  // outros do lote. Sessão que rotacionou no teste não é fixa: repetido (vermelho).
  if (conta.rotacao) return "repetido";
  const campos = ["ip", "mac", "serial", "androidId", "ipSaida", "modeloBuild"] as const;
  let faltou = false;
  for (const campo of campos) {
    const valor = conta[campo]?.toLowerCase();
    if (!valor) {
      faltou = true;
      continue;
    }
    if (doLote.filter((o) => o[campo]?.toLowerCase() === valor).length > 1) return "repetido";
  }
  return faltou ? "neutro" : "unico";
}

/**
 * "Continuar" depois de uma proxy morta: a etapa geo roda de novo (as anteriores
 * ficam). Inclui tanto as chaves compostas do agente velho (perfil, pos) quanto
 * os sub-itens do spec (foto, bio, story, destacar, perfil novo, convite, etc.),
 * para a lista voltar a rodar íntegra do ponto onde a proxy entra em jogo.
 */
export function stepsAfterProxyChange(steps: readonly JobStep[]): JobStep[] {
  const refazer = new Set([
    "geo", "rede", "limpar", "email", "cadastro",
    // agente velho (composto):
    "perfil", "pos",
    // spec 26 etapas (pós-cadastro, dependem da proxy/sessão):
    "convite", "aceitar", "foto", "bio", "story", "destacar", "abrirPerfil", "abrirDestaque", "tocarLink", "profissional", "permitir", "confirmar", "aquecer", "sessao",
  ]);
  return steps.filter((s) => s.status === "done" && !refazer.has(s.key));
}
