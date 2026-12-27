/**
 * lib/apify-reels-client.ts — reels de um perfil inteiro pela Apify
 * (actor `apify/instagram-reel-scraper`). Segunda fonte das Inspirações, usada
 * quando a HikerAPI fica sem saldo.
 *
 * Cobra por reel (US$ 2,60 por 1.000 no plano grátis, que traz US$ 5 por mês).
 * Antes de iniciar, consulta o crédito do mês e passa o que resta como teto do
 * run (`maxTotalChargeUsd`): um perfil enorme para no teto em vez de estourar.
 *
 * O actor roda em segundo plano: `startReelsRun` devolve o id e quem chama
 * acompanha com `getReelsRun`. O token nunca sai daqui (nem log, nem erro).
 */

import { httpFetch } from "@/lib/http";
import { resolveApifyTokens } from "@/lib/apify-token-pool";
import { isUsableReel, normalizeScrapedReel, type ScrapedReel } from "@/lib/scraped-reel";

const BASE_URL = "https://api.apify.com/v2";
const ACTOR = "apify~instagram-reel-scraper";
/** Teto de reels por perfil: na prática, "todos". */
const ALL_REELS = 5000;
/** Com menos que isto de crédito não vale iniciar um run. */
const MIN_CREDIT_USD = 0.05;
const RUN_TIMEOUT_SECS = 3600;
const PAGE_SIZE = 500;
/** Preço por reel no plano grátis — só para perceber que o teto cortou a lista. */
const USD_PER_REEL = 0.0026;

/** Só os campos usados: o item completo traz comentários e pesaria na memória do Worker. */
const FIELDS = [
  "id", "shortCode", "caption", "url", "videoUrl", "displayUrl", "likesCount", "commentsCount",
  "videoPlayCount", "videoViewCount", "videoDuration", "ownerUsername", "ownerFullName",
  "error", "errorDescription",
].join(",");

/**
 * `temporary` = tentar de novo daqui a pouco (rede, 429, 5xx, outro run ocupando
 * a memória). Senão, a fonte está fora (sem crédito, token recusado) e a busca
 * deve seguir para a próxima.
 */
export class ApifySourceError extends Error {
  constructor(message: string, public temporary: boolean) {
    super(message);
  }
}

export interface ApifyRun {
  id: string;
  status: string;
  datasetId: string;
  maxChargeUsd: number | null;
}

export function apifyConfigured(): boolean {
  return resolveApifyTokens().length > 0;
}

interface ApiReply {
  status: number;
  type: string;
  body: any;
}

async function call(token: string, path: string, init?: { method: string; body: string }): Promise<ApiReply> {
  let res: Response;
  try {
    res = await httpFetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ApifySourceError(`Apify: ${err instanceof Error ? err.message : "falha de rede"}`, true);
  }
  const body = await res.json().catch(() => null);
  const type = typeof body?.error?.type === "string" ? body.error.type : "";
  if (res.status === 408 || res.status === 429 || res.status >= 500 || type === "actor-memory-limit-exceeded") {
    throw new ApifySourceError(`Apify: HTTP ${res.status} ${type}`.trim(), true);
  }
  return { status: res.status, type, body };
}

function toRun(data: any): ApifyRun {
  const max = Number(data?.options?.maxTotalChargeUsd);
  return {
    id: String(data?.id ?? ""),
    status: String(data?.status ?? ""),
    datasetId: String(data?.defaultDatasetId ?? ""),
    maxChargeUsd: Number.isFinite(max) && max > 0 ? max : null,
  };
}

/** Inicia a coleta de todos os reels do perfil. Devolve o id do run. */
export async function startReelsRun(username: string): Promise<string> {
  let reason = "sem token";
  for (const token of resolveApifyTokens()) {
    const limits = await call(token, "/users/me/limits");
    if (limits.status !== 200) {
      reason = "token recusado";
      continue;
    }
    const max = Number(limits.body?.data?.limits?.maxMonthlyUsageUsd);
    const used = Number(limits.body?.data?.current?.monthlyUsageUsd);
    const credit = Math.floor((max - used) * 100) / 100;
    if (!(credit >= MIN_CREDIT_USD)) {
      reason = "sem crédito neste mês";
      continue;
    }

    const params = new URLSearchParams({ maxTotalChargeUsd: String(credit), timeout: String(RUN_TIMEOUT_SECS) });
    const started = await call(token, `/acts/${ACTOR}/runs?${params}`, {
      method: "POST",
      body: JSON.stringify({ username: [username], resultsLimit: ALL_REELS, skipPinnedPosts: false }),
    });
    const id = toRun(started.body?.data).id;
    if (started.status < 300 && id) return id;
    reason = `recusou iniciar (HTTP ${started.status}${started.type ? ` ${started.type}` : ""})`;
  }
  throw new ApifySourceError(reason, false);
}

/** Resposta do primeiro token que enxerga o recurso (o run é da conta que o iniciou). */
async function getWithAnyToken(path: string): Promise<any> {
  let status = 0;
  for (const token of resolveApifyTokens()) {
    const reply = await call(token, path);
    if (reply.status === 200) return reply.body;
    status = reply.status;
  }
  throw new ApifySourceError(`busca não encontrada (HTTP ${status})`, false);
}

export async function getReelsRun(runId: string): Promise<ApifyRun> {
  return toRun((await getWithAnyToken(`/actor-runs/${encodeURIComponent(runId)}`))?.data);
}

export interface ApifyReel extends ScrapedReel {
  fullName: string | null;
}

export interface ApifyRunReels {
  reels: ApifyReel[];
  /** Quando não veio nenhum reel: o motivo, para mostrar ao usuário. */
  emptyReason: string;
}

/**
 * O actor acessa sem login. Perfil restrito (18+) abre só para quem está
 * logado: ele termina com sucesso e devolve um item de aviso, sem vídeo.
 */
function describeEmpty(problem: string): string {
  if (problem && !/restrict|login|log in|age/i.test(problem)) {
    return `não conseguiu ler o perfil (${problem.slice(0, 150)})`;
  }
  return "não veio nenhum reel. O perfil deve ser restrito para maiores de 18 anos ou privado, e o Apify acessa sem login";
}

/** Todos os reels com vídeo que o run gravou. */
export async function listRunReels(datasetId: string, username: string): Promise<ApifyRunReels> {
  const reels: ApifyReel[] = [];
  let problem = "";
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE), fields: FIELDS });
    const items = await getWithAnyToken(`/datasets/${encodeURIComponent(datasetId)}/items?${params}`);
    if (!Array.isArray(items)) throw new ApifySourceError("Apify: lista em formato inesperado", true);
    items.forEach((item, i) => {
      if (!problem && typeof item.error === "string") {
        problem = [item.error, item.errorDescription].filter((t) => typeof t === "string" && t).join(": ");
      }
      const reel = normalizeScrapedReel(item, username, offset + i);
      if (!isUsableReel(reel)) return;
      reels.push({
        ...reel,
        // Este actor manda videoPlayCount, o número que o Instagram mostra.
        views: Number(item.videoPlayCount) || reel.views,
        fullName: typeof item.ownerFullName === "string" && item.ownerFullName ? item.ownerFullName : null,
      });
    });
    if (items.length < PAGE_SIZE) return { reels, emptyReason: describeEmpty(problem) };
  }
}

/** O run terminou por ter gasto o crédito que restava, não por ter chegado ao fim do perfil? */
export function hitChargeLimit(run: ApifyRun, reelCount: number): boolean {
  return run.maxChargeUsd !== null && reelCount * USD_PER_REEL >= run.maxChargeUsd * 0.95;
}
