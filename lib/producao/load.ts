import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "@/lib/queue-insights/load";
import type { AppMeta, Modelo, ModeloMidia, ProducaoResponse, PoolMidia, PoolTexto } from "./types";
import { LIMITE_TESTERS_PADRAO, modoDoApp } from "./apps";

/** Leitura da aba Produção: modelos (com pools) e apps Meta do usuário. */

interface ModeloRow {
  id: string;
  nome: string;
  ativo: boolean;
  criado_em: string;
}

interface MidiaRow {
  id: string;
  modelo_id: string;
  pool: string;
  public_url: string | null;
  texto: string | null;
  estado: string;
  job_id: string | null;
  criado_em: string;
}

interface AppRow {
  id: string;
  nome: string;
  link_add: string;
  perfil_destaque: string | null;
  nome_destaque: string | null;
  ig_app_id?: string | null;
  modo?: string | null;
  contas_conectadas?: number | null;
  limite_testers?: number | null;
  ativo: boolean;
  criado_em: string;
}

const POOLS: ReadonlySet<string> = new Set(["perfil", "story", "bio", "legenda_sticker", "legenda_destaque"]);

function toMidia(row: MidiaRow): ModeloMidia | null {
  if (!POOLS.has(row.pool)) return null;
  return {
    id: row.id,
    modeloId: row.modelo_id,
    pool: row.pool as PoolMidia | PoolTexto,
    publicUrl: row.public_url,
    texto: row.texto,
    estado: row.estado === "usada" ? "usada" : "livre",
    jobId: row.job_id,
    criadoEm: row.criado_em,
  };
}

export async function loadProducao(admin: SupabaseClient, userId: string): Promise<ProducaoResponse> {
  const modelosRes = await admin
    .from("prod_modelos")
    .select("id, nome, ativo, criado_em")
    .eq("user_id", userId)
    .order("criado_em", { ascending: true });
  if (isMissingSchemaError(modelosRes.error)) {
    return { available: false, modelos: [], apps: [] };
  }
  if (modelosRes.error) throw new Error(modelosRes.error.message);

  const [midiasRes, appsRes] = await Promise.all([
    admin
      .from("prod_modelo_midias")
      .select("id, modelo_id, pool, public_url, texto, estado, job_id, criado_em")
      .eq("user_id", userId)
      .order("criado_em", { ascending: true })
      .limit(2000),
    admin
      .from("prod_apps_meta")
      .select("id, nome, link_add, perfil_destaque, nome_destaque, ig_app_id, modo, contas_conectadas, limite_testers, ativo, criado_em")
      .eq("user_id", userId)
      .order("criado_em", { ascending: true }),
  ]);
  if (midiasRes.error && !isMissingSchemaError(midiasRes.error)) throw new Error(midiasRes.error.message);
  if (appsRes.error && !isMissingSchemaError(appsRes.error)) throw new Error(appsRes.error.message);

  const midiasPorModelo = new Map<string, ModeloMidia[]>();
  for (const row of (midiasRes.data ?? []) as unknown as MidiaRow[]) {
    const midia = toMidia(row);
    if (!midia) continue;
    const lista = midiasPorModelo.get(row.modelo_id) ?? [];
    lista.push(midia);
    midiasPorModelo.set(row.modelo_id, lista);
  }

  const modelos: Modelo[] = ((modelosRes.data ?? []) as unknown as ModeloRow[]).map((row) => ({
    id: row.id,
    nome: row.nome,
    ativo: row.ativo,
    criadoEm: row.criado_em,
    midias: midiasPorModelo.get(row.id) ?? [],
  }));

  const apps: AppMeta[] = ((appsRes.data ?? []) as unknown as AppRow[]).map((row) => ({
    id: row.id,
    nome: row.nome,
    linkAdd: row.link_add,
    perfilDestaque: row.perfil_destaque,
    nomeDestaque: row.nome_destaque,
    igAppId: row.ig_app_id ?? null,
    modo: modoDoApp(row.modo),
    contasConectadas: row.contas_conectadas ?? 0,
    limiteTesters: row.limite_testers ?? LIMITE_TESTERS_PADRAO,
    ativo: row.ativo,
    criadoEm: row.criado_em,
  }));

  return { available: true, modelos, apps };
}
