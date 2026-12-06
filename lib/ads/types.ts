export type AdsPerfilStatus =
  | "fila"
  | "criando"
  | "aguardando_otp"
  | "convite"
  | "conectando"
  | "conectada"
  | "caida"
  | "caiu"
  | "bloqueada"
  | "removida";

export interface AdsPerfil {
  id: string;
  jobId: string;
  loteId: string;
  perfilId: string | null;
  adsProfileId: string | null;
  username: string | null;
  status: AdsPerfilStatus;
  motivo: string | null;
  criadoEm: string;
  steps: unknown[];
  jobStatus: string;
  jobKind: string;
  midiaPerfilUrl: string | null;
  midiaStoryUrl: string | null;
  textoBio: string | null;
  textoLegenda: string | null;
  proxyIp: string | null;
}

export interface AdsPoolContagem {
  perfil: { livre: number; usada: number };
  story: { livre: number; usada: number };
  bio: { livre: number; usada: number };
  legenda: { livre: number; usada: number };
}

export interface AdsMidia {
  id: string;
  tipo: "perfil" | "story";
  public_url: string;
  estado: "livre" | "usada";
  criado_em: string;
}

export interface AdsTexto {
  id: string;
  tipo: "bio" | "legenda";
  texto: string;
  estado: "livre" | "usada";
  criado_em: string;
}

export interface AdsLote {
  id: string;
  quantidade: number;
  portalLink: string;
  linkSaas: string;
  linkSuite: string;
  linkSticker: string | null;
  legendaSticker: string | null;
  nomeDestaque: string | null;
  bio: string | null;
  status: string;
  criadoEm: string;
  perfis: AdsPerfil[];
}

export interface AdsAgentProxyInfo {
  total: number;
  livres: number;
  intervaloMin: number;
}

export interface AdsAgent {
  id: string;
  online: boolean;
  lastSeenAt: string | null;
  agentVersion: string | null;
  hostname: string | null;
  slots: number | null;
  media: AdsAgentMedia;
  adsProfiles: AdsAvailableProfile[];
  proxyInfo: AdsAgentProxyInfo;
  criadoEm: string;
}

export interface AdsAgentMedia {
  story: string[];
  perfil: string[];
}

export interface AdsAvailableProfile {
  id: string;
  serial: string;
  name: string;
  remark: string;
  group: string;
}

export interface AdsResponse {
  available: boolean;
  agents: AdsAgent[];
  lotes: AdsLote[];
  contadores: AdsContadores;
}

export interface AdsContadores {
  total: number;
  criadas: number;
  convites: number;
  conectadas: number;
  caidas: number;
  caiu: number;
  rodando: number;
  falhas: number;
}

export interface AdsContadoresProgresso {
  rodando: number;
  criadas: number;
  falhas: number;
  caiu: number;
  totalRodando: number;
  totalCriadas: number;
  totalFalhas: number;
  totalCaiu: number;
  temLoteAtivo: boolean;
}

export const MOTIVOS_ALERTA: string[] = [
  "CAPTCHA",
  "OTP_TIMEOUT",
  "PROXY_FORA",
  "PROXY_MORTA",
  "PROXY_ROTANDO",
  "PROXY_ESGOTADA",
  "PROFISSIONAL_FALHOU",
  "SESSAO_NAO_EXPORTADA",
];
