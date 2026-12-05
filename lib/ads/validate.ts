export interface LoteValidated {
  adsProfileIds: string[];
  proxy: ParsedProxy | null;
  portalLink: string;
  linkSaas: string;
  linkSuite: string;
  legendaSticker: string | null;
  nomeDestaque: string | null;
  bio: string | null;
}

export interface ParsedProxy {
  host: string;
  port: string;
  user: string;
  pass: string;
}

function isUrl(v: string): boolean {
  try {
    new URL(v);
    return true;
  } catch {
    return false;
  }
}

export function validateLote(body: Record<string, unknown>): { error: string } | { value: LoteValidated } {
  const rawIds = typeof body.adsProfileIds === "string" ? body.adsProfileIds.trim() : "";
  const adsProfileIds = rawIds
    .split(/[\n,]+/)
    .map((s: string) => s.trim())
    .filter(Boolean);

  if (adsProfileIds.length === 0) {
    return { error: "Informe pelo menos um ID de perfil do AdsPower." };
  }
  if (adsProfileIds.length > 20) {
    return { error: "Máximo 20 perfis por lote." };
  }

  let proxy: ParsedProxy | null = null;
  const rawProxy = typeof body.proxy === "string" ? body.proxy.trim() : "";
  if (rawProxy) {
    const parts = rawProxy.split(":");
    if (parts.length !== 4) {
      return { error: "Proxy inválida: use host:porta:usuário:senha." };
    }
    const [host, port, user, pass] = parts;
    if (!host || !port || !user || !pass) {
      return { error: "Proxy: todos os campos são obrigatórios." };
    }
    proxy = { host, port, user, pass };
  }

  const portalLink = typeof body.portalLink === "string" ? body.portalLink.trim() : "";
  const linkSaas = typeof body.linkSaas === "string" ? body.linkSaas.trim() : "";
  const linkSuite = typeof body.linkSuite === "string" ? body.linkSuite.trim() : "";

  if (!isUrl(portalLink)) return { error: "Portal link inválido." };
  if (!isUrl(linkSaas)) return { error: "Link SaaS inválido." };
  if (!isUrl(linkSuite)) return { error: "Link Suite inválido." };

  const legendaSticker = typeof body.legendaSticker === "string" && body.legendaSticker.trim()
    ? body.legendaSticker.trim()
    : null;
  const nomeDestaque = typeof body.nomeDestaque === "string" && body.nomeDestaque.trim()
    ? body.nomeDestaque.trim()
    : null;
  const bio = typeof body.bio === "string" && body.bio.trim() ? body.bio.trim() : null;

  return {
    value: { adsProfileIds, proxy, portalLink, linkSaas, linkSuite, legendaSticker, nomeDestaque, bio },
  };
}
