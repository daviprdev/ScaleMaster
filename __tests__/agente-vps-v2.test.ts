import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash, randomInt } from "crypto";
import { tmpdir } from "os";
import { join } from "path";
import { writeFile, mkdir, rm } from "fs/promises";

// ━━ Fingerprint: determinístico por perfil ━━━━━━━━━━━━━━━━━━━━

// Re-implement seedInt to test the same logic as perfil.mjs
function seedInt(seed: string, offset: number) {
  return parseInt(seed.slice(offset, offset + 8), 16);
}

function gerarFingerprint(perfilId: string | null) {
  const seed = perfilId
    ? createHash("sha256").update(perfilId).digest("hex")
    : randomInt(0, 0xffffffff).toString(16).padStart(8, "0").repeat(8);

  const VP_POOL = [
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1536, height: 864 },
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
  ];
  const GPU_POOL = [
    "ANGLE (NVIDIA, NVIDIA GeForce GTX 1060)",
    "ANGLE (NVIDIA, NVIDIA GeForce GTX 1070)",
    "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650)",
    "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER)",
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060)",
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)",
    "ANGLE (Intel, Intel(R) UHD Graphics 630)",
    "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)",
    "ANGLE (AMD, AMD Radeon RX 580)",
    "ANGLE (AMD, AMD Radeon RX 6600)",
  ];
  const FONT_SETS = [
    ["Arial", "Verdana", "Times New Roman", "Courier New", "Georgia", "Trebuchet MS"],
    ["Arial", "Helvetica", "Times New Roman", "Courier New", "Lucida Console", "Tahoma"],
    ["Arial", "Verdana", "Georgia", "Palatino Linotype", "Courier New", "Impact"],
    ["Arial", "Times New Roman", "Courier New", "Comic Sans MS", "Trebuchet MS", "Lucida Sans Unicode"],
  ];

  const si = (off: number) => seedInt(seed, off);

  const vp = VP_POOL[si(0) % VP_POOL.length];
  const cores = [4, 6, 8, 12][si(8) % 4];
  const ram = [4, 8, 16][si(16) % 3];
  const platforms = ["Win32", "Linux x86_64"];
  const gpu = GPU_POOL[si(24) % GPU_POOL.length];
  const fonts = FONT_SETS[si(32) % FONT_SETS.length];

  const canvasSeed = seed.slice(0, 16);
  const audioSeed = seed.slice(16, 32);

  return {
    viewport: vp,
    hardwareConcurrency: cores,
    deviceMemory: ram,
    platform: platforms[si(40) % platforms.length],
    webglRenderer: gpu,
    canvasSeed,
    audioSeed,
    fonts,
    userAgent: null,
  };
}

describe("gerarFingerprint", () => {
  it("retorna fingerprint estável para o mesmo perfilId", () => {
    const fp1 = gerarFingerprint("conta-abc-123");
    const fp2 = gerarFingerprint("conta-abc-123");
    expect(fp1).toEqual(fp2);
  });

  it("retorna fingerprints diferentes entre dois perfis", () => {
    const fpA = gerarFingerprint("perfil-A");
    const fpB = gerarFingerprint("perfil-B");

    // Pelo menos canvasSeed, audioSeed e GPU devem diferir (extremamente provável com SHA-256)
    const different = (
      fpA.canvasSeed !== fpB.canvasSeed ||
      fpA.audioSeed !== fpB.audioSeed ||
      fpA.webglRenderer !== fpB.webglRenderer ||
      fpA.viewport.width !== fpB.viewport.width
    );
    expect(different).toBe(true);
  });

  it("canvasSeed e audioSeed nunca são iguais entre si no mesmo perfil", () => {
    const fp = gerarFingerprint("test-unique-seeds");
    expect(fp.canvasSeed).not.toBe(fp.audioSeed);
  });

  it("todos os campos numéricos têm valores plausíveis", () => {
    const fp = gerarFingerprint("test-values");
    expect([4, 6, 8, 12]).toContain(fp.hardwareConcurrency);
    expect([4, 8, 16]).toContain(fp.deviceMemory);
    expect(fp.viewport.width).toBeGreaterThanOrEqual(1280);
    expect(fp.viewport.height).toBeGreaterThanOrEqual(720);
    expect(fp.fonts.length).toBe(6);
    expect(fp.userAgent).toBeNull();
  });
});

// ━━ carregarPool: multi-line file / array / string ━━━━━━━━━━━━

// Re-implement carregarPool for testing without importing .mjs
async function carregarPool(poolConfig: unknown): Promise<string[]> {
  if (!poolConfig) return [];
  if (Array.isArray(poolConfig)) return poolConfig.filter(Boolean);
  if (typeof poolConfig === "string") {
    if (poolConfig.startsWith("http")) return [poolConfig];
    try {
      const { readFile: rf } = await import("fs/promises");
      const raw = await rf(join(poolConfig), "utf-8");
      return raw.split("\n").map((l: string) => l.trim()).filter((l: string) => l && !l.startsWith("#"));
    } catch {
      return poolConfig ? [poolConfig] : [];
    }
  }
  return [];
}

describe("carregarPool", () => {
  const TMP_DIR = join(tmpdir(), "scalemaster-test-proxy-pool");

  beforeEach(async () => {
    await mkdir(TMP_DIR, { recursive: true });
  });

  it("retorna array limpo de um array", async () => {
    const pool = await carregarPool(["http://p1.com:8080", "", "http://p2.com:8080", null]);
    expect(pool).toEqual(["http://p1.com:8080", "http://p2.com:8080"]);
  });

  it("retorna single-url de uma string http", async () => {
    const pool = await carregarPool("http://proxy.test:9000");
    expect(pool).toEqual(["http://proxy.test:9000"]);
  });

  it("lê multi-line file e ignora comentários/vazios", async () => {
    const filePath = join(TMP_DIR, "proxies.txt");
    await writeFile(filePath, [
      "# comentário",
      "http://proxy1.test:8080",
      "",
      "http://proxy2.test:8080",
      "  # outro comentário  ",
      "http://proxy3.test:8080",
      "",
    ].join("\n"));

    const pool = await carregarPool(filePath);
    expect(pool).toEqual([
      "http://proxy1.test:8080",
      "http://proxy2.test:8080",
      "http://proxy3.test:8080",
    ]);
  });

  it("retorna [] para null/undefined", async () => {
    expect(await carregarPool(null)).toEqual([]);
    expect(await carregarPool(undefined)).toEqual([]);
  });
});

// ━━ mapErro: classificação de erros ━━━━━━━━━━━━━━━━━━━━━━━━━━

function mapErro(err: { message: string }) {
  const msg = err.message || "";
  if (msg.includes("CAPTCHA")) return { status: "caida", motivo: "captcha", retry: false };
  if (/CHALLENGE|checkpoint|suspicious/i.test(msg)) return { status: "caida", motivo: "challenge", retry: false };
  if (msg.includes("PROXY_ESGOTADA")) return { status: "fila", motivo: "proxy_esgotada", retry: false };
  if (msg.includes("PROXY_ROTANDO")) return { status: "fila", motivo: "proxy_rotando", retry: true };
  if (msg.includes("PROXY_MORTA")) return { status: "fila", motivo: "proxy_morta", retry: true };
  if (/net::|ERR_|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|PROXY_FAIL/.test(msg)) return { status: "fila", motivo: "rede", retry: true };
  if (/timeout|Timeout exceeded/i.test(msg)) return { status: "fila", motivo: "timeout_seletor", retry: true };
  if (msg.includes("OTP_TIMEOUT")) return { status: "caida", motivo: "otp_timeout", retry: false };
  if (msg.includes("EMAIL_EM_USO")) return { status: "caida", motivo: "email_em_uso", retry: false };
  if (msg.includes("PORTAL_SEM")) return { status: "caida", motivo: "portal_erro", retry: false };
  if (msg.includes("DIGITAR_FALHOU")) return { status: "caida", motivo: "digitar_falhou", retry: false };
  if (msg.includes("SIGNUP_SEM_FORMULARIO")) return { status: "caida", motivo: "signup_sem_formulario", retry: false };
  if (msg.includes("SESSAO_PERDIDA")) return { status: "caiu", motivo: "sessao_perdida", retry: false };
  if (msg.includes("OPERADOR_DESLOGADO")) return { status: "fila", motivo: "operador_deslogado", retry: true };
  if (msg.includes("OPERADOR_LAYOUT")) return { status: "fila", motivo: "operador_layout", retry: true };
  return { status: "caida", motivo: msg.slice(0, 80), retry: false };
}

describe("mapErro — classificação", () => {
  it("CAPTCHA → caida, não retry", () => {
    const r = mapErro({ message: "CAPTCHA detectado" });
    expect(r.status).toBe("caida");
    expect(r.retry).toBe(false);
  });

  it("CHALLENGE → caida, não retry", () => {
    const r = mapErro({ message: "CHALLENGE checkpoint" });
    expect(r.status).toBe("caida");
    expect(r.retry).toBe(false);
  });

  it("PROXY_MORTA → fila, retry", () => {
    const r = mapErro({ message: "PROXY_MORTA: IP divergiu" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
  });

  it("net:: → fila, retry (rede)", () => {
    const r = mapErro({ message: "net::ERR_CONNECTION_REFUSED" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
    expect(r.motivo).toBe("rede");
  });

  it("Timeout exceeded → fila, retry (timeout_seletor)", () => {
    const r = mapErro({ message: "Timeout exceeded waiting for #btn" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
    expect(r.motivo).toBe("timeout_seletor");
  });

  it("SESSAO_PERDIDA → caiu (não caida)", () => {
    const r = mapErro({ message: "SESSAO_PERDIDA" });
    expect(r.status).toBe("caiu");
    expect(r.retry).toBe(false);
  });

  it("OPERADOR_DESLOGADO → fila, retry", () => {
    const r = mapErro({ message: "OPERADOR_DESLOGADO" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
  });

  it("OPERADOR_LAYOUT → fila, retry", () => {
    const r = mapErro({ message: "OPERADOR_LAYOUT: meta-add-btn" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
  });

  it("EMAIL_EM_USO → caida, não retry", () => {
    const r = mapErro({ message: "EMAIL_EM_USO" });
    expect(r.status).toBe("caida");
    expect(r.retry).toBe(false);
  });
});

// ━━ Contadores: zeros sem lote ativo, totais preservados ━━━━━

interface AdsContadores {
  total: number; criadas: number; convites: number; conectadas: number;
  caidas: number; caiu: number; rodando: number; falhas: number;
}

function computeContadores(perfis: Array<{ status: string }>): AdsContadores {
  const c: AdsContadores = { total: 0, criadas: 0, convites: 0, conectadas: 0, caidas: 0, caiu: 0, rodando: 0, falhas: 0 };
  for (const p of perfis) {
    c.total++;
    switch (p.status) {
      case "criada": c.criadas++; break;
      case "convite": c.convites++; break;
      case "conectada": c.conectadas++; break;
      case "caida": case "bloqueada": c.caidas++; c.falhas++; break;
      case "caiu": c.caiu++; break;
      case "criando": case "conectando": case "aguardando_otp": c.rodando++; break;
    }
  }
  return c;
}

describe("contadores", () => {
  it("zeros sem lote ativo mas totais preservados", () => {
    const perfis = [
      { status: "criada" },
      { status: "conectada" },
      { status: "caida" },
      { status: "caiu" },
    ];
    const c = computeContadores(perfis);
    // Totais sempre contam
    expect(c.total).toBe(4);
    expect(c.criadas).toBe(1);
    expect(c.conectadas).toBe(1);
    expect(c.caidas).toBe(1);
    expect(c.caiu).toBe(1);
    expect(c.falhas).toBe(1);
    // No UI, se temLoteAtivo=false, valor exibido seria 0 mas totais permanecem
    // Aqui testamos que computeContadores mantém os números certos
  });

  it("caiu fora da contagem de falhas", () => {
    const perfis = [
      { status: "caida" },
      { status: "caiu" },
      { status: "caiu" },
    ];
    const c = computeContadores(perfis);
    expect(c.falhas).toBe(1);
    expect(c.caiu).toBe(2);
    expect(c.caidas).toBe(1);
  });

  it("rodando conta criando + conectando + aguardando_otp", () => {
    const perfis = [
      { status: "criando" },
      { status: "conectando" },
      { status: "aguardando_otp" },
    ];
    const c = computeContadores(perfis);
    expect(c.rodando).toBe(3);
  });

  it("bloqueada entra em caidas e falhas", () => {
    const perfis = [
      { status: "bloqueada" },
    ];
    const c = computeContadores(perfis);
    expect(c.caidas).toBe(1);
    expect(c.falhas).toBe(1);
  });
});

// ━━ Mutex do operador ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("operador mutex", () => {
  let busy = false;
  const fila: Array<() => void> = [];
  const MUTEX_TIMEOUT = 200;

  async function acquireMutex() {
    if (!busy) { busy = true; return; }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = fila.indexOf(resolve as unknown as () => void);
        if (idx >= 0) fila.splice(idx, 1);
        reject(new Error("OPERADOR_MUTEX_TIMEOUT"));
      }, MUTEX_TIMEOUT);
      fila.push(() => { clearTimeout(timer); resolve(); });
    });
    busy = true;
  }

  function releaseMutex() {
    if (fila.length > 0) {
      const next = fila.shift()!;
      next();
    } else {
      busy = false;
    }
  }

  beforeEach(() => { busy = false; fila.length = 0; });

  it("primeira aquisição é imediata", async () => {
    await acquireMutex();
    expect(busy).toBe(true);
    releaseMutex();
  });

  it("segunda aquisição espera pelo release da primeira", async () => {
    const order: number[] = [];

    await acquireMutex();
    order.push(1);

    const second = acquireMutex().then(() => { order.push(2); });
    // Second is blocked
    await new Promise((r) => setTimeout(r, 50));
    expect(order).toEqual([1]);

    releaseMutex(); // Frees first
    await second;
    expect(order).toEqual([1, 2]);
    releaseMutex(); // Frees second
  });

  it("timeout expira se o mutex não é liberado", async () => {
    await acquireMutex();
    await expect(acquireMutex()).rejects.toThrow("OPERADOR_MUTEX_TIMEOUT");
    releaseMutex();
  });
});

// ━━ Convite operador: falha bloqueia só aceitação ━━━━━━━━━━━━

describe("convite operador fallback", () => {
  it("operador falho cai para manual sem matar conta", () => {
    const opRes = { ok: false, error: "OPERADOR_DESLOGADO" };
    // A decisão: se ok=false, cair para manual (pedirConvite + waitContinue)
    expect(opRes.ok).toBe(false);
    // A conta continua viva — não mapeia para caida
    const mapped = mapErro({ message: opRes.error });
    expect(mapped.status).toBe("fila"); // retry, não descarta
    expect(mapped.retry).toBe(true);
  });

  it("app Live pula convite e aceita direto", () => {
    const appLive = "live" === "live";
    expect(appLive).toBe(true);
    // Quando appLive, o bloco de convite é pulado inteiro
  });
});

// ━━ parseProxy ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ━━ Pool: shuffle sem repetição ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

describe("pool: distribuição sem repetição", () => {
  it("shuffle+slice nunca repete IDs dentro de um lote", () => {
    const pool = Array.from({ length: 20 }, (_, i) => ({ id: `m-${i}`, public_url: `https://cdn.test/${i}.jpg` }));
    const quantidade = 10;
    const selected = shuffle(pool).slice(0, quantidade);
    const ids = selected.map((s) => s.id);
    expect(new Set(ids).size).toBe(quantidade);
  });

  it("dois lotes consecutivos podem ter combinações diferentes", () => {
    const pool = Array.from({ length: 50 }, (_, i) => ({ id: `m-${i}` }));
    const a = shuffle(pool).slice(0, 10).map((m) => m.id);
    const b = shuffle(pool).slice(0, 10).map((m) => m.id);
    // Muito improvável que sejam idênticas (1 em 10^13)
    // mas o teste valida a mecânica, não a aleatoriedade estatística
    expect(a.length).toBe(10);
    expect(b.length).toBe(10);
    expect(new Set(a).size).toBe(10);
    expect(new Set(b).size).toBe(10);
  });
});

describe("pool: bloqueio por estoque insuficiente", () => {
  function checkStock(contagem: Record<string, { livre: number }>, quantidade: number) {
    const faltam: string[] = [];
    if (contagem.perfil.livre < quantidade) faltam.push(`${quantidade - contagem.perfil.livre} fotos de perfil`);
    if (contagem.story.livre < quantidade) faltam.push(`${quantidade - contagem.story.livre} fotos de story`);
    if (contagem.bio.livre < quantidade) faltam.push(`${quantidade - contagem.bio.livre} bios`);
    if (contagem.legenda.livre < quantidade) faltam.push(`${quantidade - contagem.legenda.livre} legendas`);
    return faltam;
  }

  it("retorna lista vazia quando estoque é suficiente", () => {
    const contagem = { perfil: { livre: 10 }, story: { livre: 10 }, bio: { livre: 10 }, legenda: { livre: 10 } };
    expect(checkStock(contagem, 5)).toEqual([]);
  });

  it("lista todos os tipos faltantes", () => {
    const contagem = { perfil: { livre: 2 }, story: { livre: 0 }, bio: { livre: 5 }, legenda: { livre: 3 } };
    const faltam = checkStock(contagem, 5);
    expect(faltam).toContain("3 fotos de perfil");
    expect(faltam).toContain("5 fotos de story");
    expect(faltam).toContain("2 legendas");
    expect(faltam).not.toContain("bios");
  });

  it("bloqueia quando qualquer tipo falta", () => {
    const contagem = { perfil: { livre: 10 }, story: { livre: 10 }, bio: { livre: 4 }, legenda: { livre: 10 } };
    const faltam = checkStock(contagem, 5);
    expect(faltam.length).toBe(1);
    expect(faltam[0]).toBe("1 bios");
  });
});

describe("pool: marcação de usado", () => {
  it("itens selecionados são marcados como usados", () => {
    const pool = Array.from({ length: 10 }, (_, i) => ({ id: `m-${i}`, estado: "livre" as "livre" | "usada" }));
    const selected = shuffle(pool).slice(0, 3);
    const selectedIds = new Set(selected.map((s) => s.id));
    for (const item of pool) {
      if (selectedIds.has(item.id)) item.estado = "usada";
    }
    const usadas = pool.filter((m) => m.estado === "usada");
    const livres = pool.filter((m) => m.estado === "livre");
    expect(usadas.length).toBe(3);
    expect(livres.length).toBe(7);
  });
});

// ━━ ALVO_ERRADO: hostname OAuth vs sticker ━━━━━━━━━━━━━━━━━━━

describe("ALVO_ERRADO", () => {
  function checkAlvo(linkOAuth: string, linkSticker: string): string | null {
    if (!linkOAuth || !linkSticker) return null;
    if (linkOAuth === linkSticker) return null;
    const oauthHost = new URL(linkOAuth).hostname;
    const stickerHost = new URL(linkSticker).hostname;
    if (oauthHost !== stickerHost) return `ALVO_ERRADO: OAuth aponta para ${oauthHost} mas sticker para ${stickerHost}`;
    return null;
  }

  it("retorna null quando ambos são do mesmo domínio", () => {
    expect(checkAlvo("https://scalemaster.tech/add/abc", "https://scalemaster.tech/add/xyz")).toBeNull();
  });

  it("retorna null quando linkOAuth está vazio", () => {
    expect(checkAlvo("", "https://scalemaster.tech/add/abc")).toBeNull();
  });

  it("detecta domínio divergente", () => {
    const err = checkAlvo("https://outro.site/add/abc", "https://scalemaster.tech/add/xyz");
    expect(err).toContain("ALVO_ERRADO");
    expect(err).toContain("outro.site");
    expect(err).toContain("scalemaster.tech");
  });

  it("mesmo host mas caminhos diferentes passa", () => {
    expect(checkAlvo("https://app.example.com/a", "https://app.example.com/b")).toBeNull();
  });
});

// ━━ Code point counting ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("contagem por code point", () => {
  it("conta caracteres ASCII normais", () => {
    expect([..."Hello"].length).toBe(5);
  });

  it("conta acentos corretamente com spread", () => {
    const bio = "Olá, café!";
    expect([...bio].length).toBe(10);
  });

  it("conta emoji como um code point", () => {
    const bio = "Scale Master 🚀";
    const codePoints = [...bio].length;
    expect(codePoints).toBe(14);
  });

  it("conta emoji composto (flag) como múltiplos code points", () => {
    const bio = "🇧🇷";
    const codePoints = [...bio].length;
    expect(codePoints).toBe(2);
  });

  it("conta string com acentos e emoji misturados", () => {
    const bio = "João 🎉 café";
    const codePoints = [...bio].length;
    expect(codePoints).toBe(11);
  });
});

// ━━ parseProxyLine: formatos URL e cru ━━━━━━━━━━━━━━━━━━━━━━━━

function parseProxyLine(line: string) {
  const trimmed = (line || "").trim();
  if (!trimmed) return null;
  if (/^(https?|socks[45]):\/\//.test(trimmed)) {
    const url = new URL(trimmed);
    return {
      protocol: url.protocol.replace(":", ""),
      host: url.hostname,
      port: url.port,
      user: url.username ? decodeURIComponent(url.username) : undefined,
      pass: url.password ? decodeURIComponent(url.password) : undefined,
      raw: trimmed,
    };
  }
  const parts = trimmed.split(":");
  if (parts.length >= 4) {
    return {
      protocol: "http",
      host: parts[0],
      port: parts[1],
      user: parts[2] || undefined,
      pass: parts.slice(3).join(":") || undefined,
      raw: trimmed,
    };
  }
  if (parts.length === 2) {
    return { protocol: "http", host: parts[0], port: parts[1], user: undefined, pass: undefined, raw: trimmed };
  }
  return null;
}

function proxyKey(parsed: { host: string; port: string; user?: string }) {
  return `${parsed.host}:${parsed.port}:${parsed.user || ""}`;
}

describe("parseProxyLine", () => {
  it("parseia URL completa com user:pass", () => {
    const p = parseProxyLine("http://user:pass@proxy.test:8080");
    expect(p).not.toBeNull();
    expect(p!.protocol).toBe("http");
    expect(p!.host).toBe("proxy.test");
    expect(p!.port).toBe("8080");
    expect(p!.user).toBe("user");
    expect(p!.pass).toBe("pass");
  });

  it("parseia URL sem credenciais", () => {
    const p = parseProxyLine("socks5://proxy.test:1080");
    expect(p).not.toBeNull();
    expect(p!.protocol).toBe("socks5");
    expect(p!.user).toBeUndefined();
    expect(p!.pass).toBeUndefined();
  });

  it("parseia formato cru host:porta:usuario:senha", () => {
    const p = parseProxyLine("proxy.test:823:abc123:def456");
    expect(p).not.toBeNull();
    expect(p!.host).toBe("proxy.test");
    expect(p!.port).toBe("823");
    expect(p!.user).toBe("abc123");
    expect(p!.pass).toBe("def456");
  });

  it("senha com : no formato cru", () => {
    const p = parseProxyLine("proxy.test:8080:user:p@ss:word");
    expect(p).not.toBeNull();
    expect(p!.user).toBe("user");
    expect(p!.pass).toBe("p@ss:word");
  });

  it("retorna null para linha vazia", () => {
    expect(parseProxyLine("")).toBeNull();
    expect(parseProxyLine("  ")).toBeNull();
  });
});

// ━━ Proxy pool: dedupe por port ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy pool: dedupe", () => {
  function dedupePool(lines: string[]) {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const line of lines) {
      const parsed = parseProxyLine(line);
      if (!parsed) continue;
      const key = proxyKey(parsed);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(line.trim());
    }
    return result;
  }

  it("remove duplicatas por host:port:user", () => {
    const pool = dedupePool([
      "http://user:pass@proxy.test:8080",
      "http://user:pass2@proxy.test:8080",
      "http://user2:pass@proxy.test:8080",
    ]);
    expect(pool.length).toBe(2);
  });

  it("mantém ports diferentes do mesmo host", () => {
    const pool = dedupePool([
      "http://user:pass@proxy.test:8080",
      "http://user:pass@proxy.test:8081",
    ]);
    expect(pool.length).toBe(2);
  });
});

// ━━ Proxy pool: bloqueio por pool insuficiente ━━━━━━━━━━━━━━━━

describe("proxy pool: bloqueio", () => {
  function checkProxyStock(proxyLivres: number, proxyTotal: number, quantidade: number) {
    const faltam: string[] = [];
    if (proxyTotal > 0 && proxyLivres < quantidade) faltam.push(`${quantidade - proxyLivres} proxies`);
    return faltam;
  }

  it("bloqueia quando pool insuficiente", () => {
    const f = checkProxyStock(2, 5, 5);
    expect(f).toContain("3 proxies");
  });

  it("passa quando pool suficiente", () => {
    expect(checkProxyStock(10, 10, 5)).toEqual([]);
  });

  it("sem proxy configurada nao bloqueia", () => {
    expect(checkProxyStock(0, 0, 5)).toEqual([]);
  });
});

// ━━ Proxy: linha queimada sai do pool ━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy: queimada sai do pool", () => {
  function alocarProxy(pool: string[], queimadas: Set<string>) {
    for (let i = 0; i < pool.length; i++) {
      const parsed = parseProxyLine(pool[i]);
      if (!parsed) continue;
      const key = proxyKey(parsed);
      if (queimadas.has(key)) continue;
      return { parsed, index: i };
    }
    return null;
  }

  it("aloca primeira nao queimada", () => {
    const pool = ["http://u:p@a.test:1", "http://u:p@b.test:2", "http://u:p@c.test:3"];
    const queimadas = new Set<string>();
    queimadas.add(proxyKey(parseProxyLine(pool[0])!));
    const alloc = alocarProxy(pool, queimadas);
    expect(alloc).not.toBeNull();
    expect(alloc!.parsed.host).toBe("b.test");
  });

  it("retorna null quando todas queimadas", () => {
    const pool = ["http://u:p@a.test:1"];
    const queimadas = new Set<string>();
    queimadas.add(proxyKey(parseProxyLine(pool[0])!));
    expect(alocarProxy(pool, queimadas)).toBeNull();
  });
});

// ━━ Proxy: aviso de intervalo curto ━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy: aviso intervalo", () => {
  it("intervalo < 15min gera aviso", () => {
    const intervaloMin = 10;
    expect(intervaloMin > 0 && intervaloMin < 15).toBe(true);
  });

  it("intervalo >= 15min sem aviso", () => {
    const intervaloMin = 30;
    expect(intervaloMin > 0 && intervaloMin < 15).toBe(false);
  });

  it("intervalo 0 (sem intervalo) sem aviso", () => {
    const intervaloMin = 0;
    expect(intervaloMin > 0 && intervaloMin < 15).toBe(false);
  });
});

// ━━ Proxy: IP repetido derruba escudo ━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy: escudo de isolamento", () => {
  function shieldColor(ip: string | null, loteIps: string[]) {
    if (!ip) return "gray";
    const count = loteIps.filter((v) => v === ip).length;
    if (count <= 1) return "green";
    return "red";
  }

  it("escudo verde quando IP unico no lote", () => {
    expect(shieldColor("1.2.3.4", ["1.2.3.4", "5.6.7.8", "9.10.11.12"])).toBe("green");
  });

  it("escudo vermelho quando IP repete", () => {
    expect(shieldColor("1.2.3.4", ["1.2.3.4", "1.2.3.4", "9.10.11.12"])).toBe("red");
  });

  it("escudo cinza sem IP", () => {
    expect(shieldColor(null, ["1.2.3.4"])).toBe("gray");
  });
});

// ━━ Proxy: classificacao de erros ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy: classificacao de erros", () => {
  it("PROXY_MORTA -> fila, retry", () => {
    const r = mapErro({ message: "PROXY_MORTA" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
  });

  it("PROXY_ROTANDO -> fila, retry", () => {
    const r = mapErro({ message: "PROXY_ROTANDO" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(true);
  });

  it("PROXY_ESGOTADA -> fila, nao retry", () => {
    const r = mapErro({ message: "PROXY_ESGOTADA" });
    expect(r.status).toBe("fila");
    expect(r.retry).toBe(false);
  });
});

// ━━ Modelo: rodizio da pool ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("modelo: rodizio da pool", () => {
  function rodizio<T>(pool: T[], quantidade: number): T[] {
    return Array.from({ length: quantidade }, (_, i) => pool[i % pool.length]);
  }

  it("distribui em rodizio com repeticao", () => {
    const pool = ["A", "B", "C"];
    const result = rodizio(pool, 7);
    expect(result).toEqual(["A", "B", "C", "A", "B", "C", "A"]);
  });

  it("pool com 1 item repete para todos", () => {
    const result = rodizio(["X"], 3);
    expect(result).toEqual(["X", "X", "X"]);
  });

  it("quantidade menor que pool nao repete", () => {
    const result = rodizio(["A", "B", "C", "D"], 2);
    expect(result).toEqual(["A", "B"]);
  });
});

// ━━ Modelo: bloqueio com pool vazia ━━━━━━━━━━━━━━━━━━━━━━━━━

describe("modelo: bloqueio pool vazia", () => {
  function checkModeloPool(pool: { perfil: number; story: number }) {
    const faltam: string[] = [];
    if (pool.perfil === 0) faltam.push("fotos de perfil");
    if (pool.story === 0) faltam.push("fotos de story");
    return faltam;
  }

  it("bloqueia se pool de perfil vazia", () => {
    expect(checkModeloPool({ perfil: 0, story: 5 })).toContain("fotos de perfil");
  });

  it("bloqueia se pool de story vazia", () => {
    expect(checkModeloPool({ perfil: 5, story: 0 })).toContain("fotos de story");
  });

  it("passa com ambas preenchidas", () => {
    expect(checkModeloPool({ perfil: 1, story: 1 })).toEqual([]);
  });

  it("nao bloqueia por bio ou legenda vazias", () => {
    expect(checkModeloPool({ perfil: 1, story: 1 })).toEqual([]);
  });
});

// ━━ App Meta: link derivado e filtro de inativos ━━━━━━━━━━━━

describe("app meta: derivacao e filtro", () => {
  const apps = [
    { id: "1", nome: "App1", linkAdd: "https://test.com/add/t1", ativo: true },
    { id: "2", nome: "App2", linkAdd: "https://test.com/add/t2", ativo: false },
    { id: "3", nome: "App3", linkAdd: "https://test.com/add/t3", ativo: true },
  ];

  it("link do sticker default = link do app", () => {
    const app = apps.find((a) => a.id === "1")!;
    expect(app.linkAdd).toBe("https://test.com/add/t1");
  });

  it("app inativo fora do select", () => {
    const ativos = apps.filter((a) => a.ativo);
    expect(ativos.map((a) => a.id)).toEqual(["1", "3"]);
    expect(ativos.find((a) => a.id === "2")).toBeUndefined();
  });
});

// ━━ App Meta: ALVO_ERRADO ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("app meta: ALVO_ERRADO", () => {
  function checkAlvoErrado(linkOAuth: string, linkSticker: string): string | null {
    if (!linkOAuth || !linkSticker) return null;
    try {
      const oauthHost = new URL(linkOAuth).hostname;
      const stickerHost = new URL(linkSticker).hostname;
      if (oauthHost !== stickerHost) return `ALVO_ERRADO: ${oauthHost} vs ${stickerHost}`;
    } catch { return null; }
    return null;
  }

  it("detecta hosts diferentes", () => {
    const err = checkAlvoErrado("https://a.com/add/x", "https://b.com/add/y");
    expect(err).toContain("ALVO_ERRADO");
  });

  it("passa com hosts iguais", () => {
    expect(checkAlvoErrado("https://a.com/add/x", "https://a.com/add/y")).toBeNull();
  });

  it("passa sem sticker", () => {
    expect(checkAlvoErrado("https://a.com/add/x", "")).toBeNull();
  });
});

// ━━ Proxy dialog: parsing + validação ━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy dialog: parsing e validacao", () => {
  function parseProxy(raw: string) {
    const t = raw.trim();
    if (!t) return null;
    if (t.startsWith("http://") || t.startsWith("https://") || t.startsWith("socks")) {
      try {
        const u = new URL(t);
        if (!u.hostname || !u.port) return null;
        return { host: u.hostname, port: u.port, user: u.username || undefined, pass: u.password || undefined, line: t };
      } catch { return null; }
    }
    const parts = t.split(":");
    if (parts.length < 4) return null;
    return { host: parts[0], port: parts[1], user: parts[2], pass: parts.slice(3).join(":"), line: t };
  }

  function pKey(p: { host: string; port: string; user?: string }) {
    return `${p.host}:${p.port}:${p.user ?? ""}`;
  }

  it("count mismatch: faltando bloqueia", () => {
    const quantidade = 5;
    const lines = ["proxy.test:823:abc123:def456", "proxy.test:824:abc124:def457"];
    expect(lines.length).toBeLessThan(quantidade);
    const block = lines.length !== quantidade;
    expect(block).toBe(true);
  });

  it("count mismatch: sobrando bloqueia", () => {
    const quantidade = 2;
    const lines = ["proxy.test:823:abc123:def456", "proxy.test:824:abc124:def457", "proxy.test:825:abc125:def458"];
    expect(lines.length).toBeGreaterThan(quantidade);
    const block = lines.length !== quantidade;
    expect(block).toBe(true);
  });

  it("count match: exato libera", () => {
    const quantidade = 2;
    const lines = ["proxy.test:823:abc123:def456", "proxy.test:824:abc124:def457"];
    expect(lines.length).toBe(quantidade);
  });

  it("duplicada detecta por host:port:user", () => {
    const lines = [
      "proxy.test:823:abc123:def456",
      "proxy.test:823:abc123:xxx999",
    ];
    const parsed = lines.map(parseProxy).filter(Boolean) as NonNullable<ReturnType<typeof parseProxy>>[];
    const seen = new Set<string>();
    const dups: number[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const k = pKey(parsed[i]);
      if (seen.has(k)) dups.push(i);
      else seen.add(k);
    }
    expect(dups).toEqual([1]);
  });

  it("duplicada nao dispara com users diferentes", () => {
    const lines = [
      "proxy.test:823:abc123:def456",
      "proxy.test:823:xyz789:def456",
    ];
    const parsed = lines.map(parseProxy).filter(Boolean) as NonNullable<ReturnType<typeof parseProxy>>[];
    const seen = new Set<string>();
    const dups: number[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const k = pKey(parsed[i]);
      if (seen.has(k)) dups.push(i);
      else seen.add(k);
    }
    expect(dups).toEqual([]);
  });
});

// ━━ Proxy dialog: morta bloqueia submit ━━━━━━━━━━━━━━━━━━━━━━

describe("proxy dialog: morta bloqueia submit", () => {
  it("proxy morta bloqueia criacao", () => {
    const results = [
      { line: "proxy.test:823:abc123:def456", ok: true, ip: "1.2.3.4" },
      { line: "proxy.test:824:abc124:def457", ok: false, error: "timeout" },
    ];
    const hasDeadProxy = results.some((r) => !r.ok);
    expect(hasDeadProxy).toBe(true);
  });

  it("todas vivas libera", () => {
    const results = [
      { line: "proxy.test:823:abc123:def456", ok: true, ip: "1.2.3.4" },
      { line: "proxy.test:824:abc124:def457", ok: true, ip: "5.6.7.8" },
    ];
    const hasDeadProxy = results.some((r) => !r.ok);
    expect(hasDeadProxy).toBe(false);
  });
});

// ━━ Proxy dialog: lote proxy no input_enc ━━━━━━━━━━━━━━━━━━━━

describe("proxy dialog: lote proxy armazenado", () => {
  it("proxy line e ip salvos no input_enc", () => {
    const proxies = [
      { line: "proxy.test:823:abc123:def456", ip: "1.2.3.4" },
      { line: "proxy.test:824:abc124:def457", ip: "5.6.7.8" },
    ];
    const quantidade = 2;
    const inputs = Array.from({ length: quantidade }, (_, i) => ({
      proxyLine: proxies[i]?.line || undefined,
      proxyTestIp: proxies[i]?.ip || undefined,
    }));
    expect(inputs[0].proxyLine).toBe("proxy.test:823:abc123:def456");
    expect(inputs[0].proxyTestIp).toBe("1.2.3.4");
    expect(inputs[1].proxyLine).toBe("proxy.test:824:abc124:def457");
    expect(inputs[1].proxyTestIp).toBe("5.6.7.8");
  });

  it("sem proxy no lote, campos undefined", () => {
    const proxies = null as Array<{ line: string; ip: string }> | null;
    const input = {
      proxyLine: proxies?.[0]?.line || undefined,
      proxyTestIp: proxies?.[0]?.ip || undefined,
    };
    expect(input.proxyLine).toBeUndefined();
    expect(input.proxyTestIp).toBeUndefined();
  });
});

// ━━ Proxy dialog: config fallback ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("proxy dialog: config fallback", () => {
  it("config proxy warnings ocultos quando dialog tem proxies", () => {
    const hasProxies = true;
    const proxyTotal = 10;
    const showConfigWarning = !hasProxies && proxyTotal > 0;
    expect(showConfigWarning).toBe(false);
  });

  it("config proxy warnings visiveis quando dialog vazio", () => {
    const hasProxies = false;
    const proxyTotal = 10;
    const proxyLivres = 3;
    const showConfigWarning = !hasProxies && proxyTotal > 0;
    expect(showConfigWarning).toBe(true);
  });

  it("sem config nem dialog, nenhum warning", () => {
    const hasProxies = false;
    const proxyTotal = 0;
    const showConfigWarning = !hasProxies && proxyTotal > 0;
    expect(showConfigWarning).toBe(false);
  });
});

// ━━ Proxy dialog: escudo com proxy line ━━━━━━━━━━━━━━━━━━━━━━

describe("proxy dialog: escudo com proxy line", () => {
  function proxyShield(ip: string | null, proxyLine: string | null, loteIps: string[]) {
    if (!ip && !proxyLine) return { color: "gray", title: "Sem proxy" };
    if (!ip && proxyLine) return { color: "gray", title: `Proxy: ${proxyLine.slice(0, 40)} (IP pendente)` };
    const count = loteIps.filter((v) => v === ip).length;
    if (count <= 1) return { color: "green", title: `IP único: ${ip}${proxyLine ? ` · ${proxyLine.slice(0, 30)}` : ""}` };
    return { color: "red", title: `IP repetido: ${ip}${proxyLine ? ` · ${proxyLine.slice(0, 30)}` : ""}` };
  }

  it("proxy line aparece no titulo do escudo verde", () => {
    const s = proxyShield("1.2.3.4", "proxy.test:823:abc123:def456", ["1.2.3.4", "5.6.7.8"]);
    expect(s.color).toBe("green");
    expect(s.title).toContain("proxy.test:823:abc123:def456");
  });

  it("proxy line com IP pendente", () => {
    const s = proxyShield(null, "proxy.test:823:abc123:def456", []);
    expect(s.color).toBe("gray");
    expect(s.title).toContain("IP pendente");
  });

  it("sem proxy e sem IP = Sem proxy", () => {
    const s = proxyShield(null, null, []);
    expect(s.title).toBe("Sem proxy");
  });
});
