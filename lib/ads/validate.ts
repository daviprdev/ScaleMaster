interface LoteInput {
  quantidade: number;
  proxies: string[];
  portalLink: string;
  linkSaas: string;
  linkSuite: string;
  legendaSticker?: string;
  nomeDestaque?: string;
  bio?: string;
}

export interface LoteValidated {
  quantidade: number;
  proxies: ParsedProxy[];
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
  const quantidade = typeof body.quantidade === "number" ? body.quantidade : NaN;
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 9) {
    return { error: "Quantidade deve ser de 1 a 9." };
  }

  const rawProxies = body.proxies;
  if (!Array.isArray(rawProxies)) {
    return { error: "Proxies deve ser uma lista." };
  }
  if (rawProxies.length !== quantidade) {
    return { error: `Informe exatamente ${quantidade} prox${quantidade === 1 ? "y" : "ies"} (recebeu ${rawProxies.length}).` };
  }

  const proxies: ParsedProxy[] = [];
  const ips = new Set<string>();
  for (let i = 0; i < rawProxies.length; i++) {
    const line = typeof rawProxies[i] === "string" ? (rawProxies[i] as string).trim() : "";
    const parts = line.split(":");
    if (parts.length !== 4) {
      return { error: `Proxy ${i + 1} inválida: use host:porta:usuário:senha.` };
    }
    const [host, port, user, pass] = parts;
    if (!host || !port || !user || !pass) {
      return { error: `Proxy ${i + 1}: todos os campos são obrigatórios.` };
    }
    const ipKey = `${host}:${port}`;
    if (ips.has(ipKey)) {
      return { error: `Proxy ${i + 1}: IP de saída repetido (${host}:${port}).` };
    }
    ips.add(ipKey);
    proxies.push({ host, port, user, pass });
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
    value: { quantidade, proxies, portalLink, linkSaas, linkSuite, legendaSticker, nomeDestaque, bio },
  };
}
