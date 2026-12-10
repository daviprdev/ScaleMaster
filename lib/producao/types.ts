/**
 * Aba Produção: modelos de conta (pools de mídia e texto) e apps Meta.
 * Tipos do cliente e das rotas /api/producao/*. SQL em supabase/producao.sql.
 */

export type PoolMidia = "perfil" | "story";
export type PoolTexto = "bio" | "legendaSticker" | "legendaDestaque";
export const POOL_TEXTO_CHAVE: Record<PoolTexto, string> = {
  bio: "bio",
  legendaSticker: "legenda_sticker",
  legendaDestaque: "legenda_destaque",
};

export interface ModeloMidia {
  id: string;
  modeloId: string;
  pool: PoolMidia | PoolTexto;
  publicUrl: string | null;
  texto: string | null;
  estado: "livre" | "usada";
  jobId: string | null;
  criadoEm: string;
}

export interface Modelo {
  id: string;
  nome: string;
  ativo: boolean;
  criadoEm: string;
  /** Pools carregadas junto (rota GET /api/producao/modelos). */
  midias: ModeloMidia[];
}

/** dev = convite/aceitar obrigatórios no NOVA_CONTA; live = dispensados (10/12). */
export type ModoApp = "dev" | "live";

export interface AppMeta {
  id: string;
  nome: string;
  linkAdd: string;
  perfilDestaque: string | null;
  nomeDestaque: string | null;
  /** ID do app na Meta (convite de testador). null = NEXT_PUBLIC_META_CLIENT_ID. */
  igAppId: string | null;
  modo: ModoApp;
  contasConectadas: number;
  limiteTesters: number;
  ativo: boolean;
  criadoEm: string;
}

export interface ProducaoResponse {
  available: boolean;
  modelos: Modelo[];
  apps: AppMeta[];
}

/** Normalização pedida no upload: perfil quadrado, story vertical, jpg 85. */
export const NORMALIZACAO: Record<PoolMidia, { largura: number; altura: number }> = {
  perfil: { largura: 1080, altura: 1080 },
  story: { largura: 1080, altura: 1920 },
};

/** Limites dos textos do lote (iguais aos do LoteDialog). */
export const BIO_MAX = 150;
export const STICKER_MAX = 100;
export const DESTAQUE_MAX = 40;
