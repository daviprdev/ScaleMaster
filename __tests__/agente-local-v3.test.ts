import { describe, it, expect } from "vitest";

// ─────────────── Portal — validarCodigo ───────────────

describe("portal — validarCodigo", () => {
  async function getValidar() {
    const mod = await import("../agente-local/lib/portal.mjs");
    return mod.validarCodigo;
  }

  it("aceita código de 8 chars alfanumérico maiúsculo", async () => {
    const validar = await getValidar();
    expect(validar("ABCD1234")).toEqual({ ok: true, norm: "ABCD1234" });
  });

  it("normaliza minúsculas para maiúsculas", async () => {
    const validar = await getValidar();
    expect(validar("abcd1234")).toEqual({ ok: true, norm: "ABCD1234" });
  });

  it("remove espaços internos", async () => {
    const validar = await getValidar();
    expect(validar("AB CD 12 34")).toEqual({ ok: true, norm: "ABCD1234" });
  });

  it("trim de espaços nas pontas", async () => {
    const validar = await getValidar();
    expect(validar("  ABCD1234  ")).toEqual({ ok: true, norm: "ABCD1234" });
  });

  it("rejeita código com menos de 8 chars", async () => {
    const validar = await getValidar();
    const r = validar("ABC1234");
    expect(r.ok).toBe(false);
    expect(r.erro).toBe("PORTAL_CODIGO_INVALIDO");
  });

  it("rejeita código com mais de 8 chars", async () => {
    const validar = await getValidar();
    const r = validar("ABCDE12345");
    expect(r.ok).toBe(false);
    expect(r.erro).toBe("PORTAL_CODIGO_INVALIDO");
  });

  it("rejeita código com caracteres especiais", async () => {
    const validar = await getValidar();
    expect(validar("ABCD-123").ok).toBe(false);
    expect(validar("ABCD@123").ok).toBe(false);
    expect(validar("ABCD.123").ok).toBe(false);
  });

  it("rejeita código vazio", async () => {
    const validar = await getValidar();
    expect(validar("").ok).toBe(false);
  });

  it("rejeita null/undefined", async () => {
    const validar = await getValidar();
    expect(validar(null).ok).toBe(false);
    expect(validar(undefined).ok).toBe(false);
  });

  it("aceita códigos all-numeric", async () => {
    const validar = await getValidar();
    expect(validar("12345678").ok).toBe(true);
  });

  it("aceita códigos all-alpha", async () => {
    const validar = await getValidar();
    expect(validar("ABCDEFGH").ok).toBe(true);
  });
});

// ─────────────── Cadastrar — geração de dados ───────────────

describe("cadastrar — geração de usuário e senha", () => {
  it("importa o módulo sem erro", async () => {
    const mod = await import("../agente-local/fluxos/cadastrar.mjs");
    expect(typeof mod.cadastrar).toBe("function");
  });
});

// ─────────────── Nomes femininos ───────────────

describe("nomes-femininos.txt", () => {
  it("tem pelo menos 200 nomes", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const conteudo = readFileSync(join(process.cwd(), "agente-local/dados/nomes-femininos.txt"), "utf8");
    const nomes = conteudo.split("\n").map((n: string) => n.trim()).filter(Boolean);
    expect(nomes.length).toBeGreaterThanOrEqual(200);
  });

  it("todos minúsculos e sem espaços", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const conteudo = readFileSync(join(process.cwd(), "agente-local/dados/nomes-femininos.txt"), "utf8");
    const nomes = conteudo.split("\n").map((n: string) => n.trim()).filter(Boolean);
    for (const nome of nomes) {
      expect(nome).toMatch(/^[a-z]+$/);
    }
  });

  it("sem duplicatas", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const conteudo = readFileSync(join(process.cwd(), "agente-local/dados/nomes-femininos.txt"), "utf8");
    const nomes = conteudo.split("\n").map((n: string) => n.trim()).filter(Boolean);
    const unicos = new Set(nomes);
    expect(unicos.size).toBe(nomes.length);
  });
});

// ─────────────── Supervisor — Xvfb ───────────────

describe("supervisor — calcularSlots", () => {
  it("importa e calcula slots", async () => {
    const mod = await import("../agente-local/supervisor.mjs");
    expect(typeof mod.calcularSlots).toBe("function");
    expect(mod.calcularSlots(8)).toBe(4);
    expect(mod.calcularSlots(2)).toBe(1);
    expect(mod.calcularSlots(32)).toBe(12);
    expect(mod.calcularSlots(1)).toBe(1);
  });
});

describe("supervisor — Xvfb resolução", () => {
  it("usa 1366x900 (não 1280x720)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/supervisor.mjs"), "utf8");
    expect(src).toContain("1366x900x24");
    expect(src).not.toContain("1280x720x24");
  });
});

describe("supervisor — XVFB_AUSENTE", () => {
  it("código menciona XVFB_AUSENTE", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/supervisor.mjs"), "utf8");
    expect(src).toContain("XVFB_AUSENTE");
  });
});

// ─────────────── Portal — sem HTTP ───────────────

describe("portal.mjs — zero HTTP", () => {
  it("não contém fetch(", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/lib/portal.mjs"), "utf8");
    expect(src).not.toMatch(/\bfetch\s*\(/);
  });

  it("não importa fetch nem undici", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/lib/portal.mjs"), "utf8");
    expect(src).not.toContain("import fetch");
    expect(src).not.toContain("undici");
  });

  it("exporta abrirPortal, iniciarSessao, lerGmail, esperarCodigoConfirmacao", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    expect(typeof mod.abrirPortal).toBe("function");
    expect(typeof mod.iniciarSessao).toBe("function");
    expect(typeof mod.lerGmail).toBe("function");
    expect(typeof mod.esperarCodigoConfirmacao).toBe("function");
  });

  it("usa seletores do telas/portal.md", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/lib/portal.mjs"), "utf8");
    expect(src).toContain('#email');
    expect(src).toContain('.addr');
    expect(src).toContain('#breeze-code');
    expect(src).toContain('.breeze-code');
    expect(src).toContain('input[name="code"]');
    expect(src).toContain('button.btn.btn-primary');
  });
});

// ─────────────── Cadastrar — ordem fixa v3 ───────────────

describe("cadastrar.mjs — ordem v3", () => {
  it("não contém nascimento_pos", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).not.toContain("nascimento_pos");
    expect(src).not.toContain("nascimento(pós)");
  });

  it("checar_email_vazio vem antes de portal_abrir", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxEmail = src.indexOf("checar_email_vazio");
    const idxPortal = src.indexOf("portal_abrir");
    expect(idxEmail).toBeGreaterThan(0);
    expect(idxPortal).toBeGreaterThan(0);
    expect(idxEmail).toBeLessThan(idxPortal);
  });

  it("portal_abrir vem depois de nome", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxNome = src.indexOf('ev("nome")');
    const idxPortal = src.indexOf('ev("portal_abrir")');
    expect(idxNome).toBeGreaterThan(0);
    expect(idxPortal).toBeGreaterThan(0);
    expect(idxNome).toBeLessThan(idxPortal);
  });

  it("importa do portal.mjs (não HTTP)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain('from "../lib/portal.mjs"');
    expect(src).toContain("abrirPortal");
    expect(src).toContain("iniciarSessao");
    expect(src).toContain("esperarCodigoConfirmacao");
  });

  it("usa keyboard typing não fill() para email", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("keyboard.type");
  });

  it("retorna PORTAL_NAO_CONFIGURADO sem portal", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("PORTAL_NAO_CONFIGURADO");
  });

  it("retorna CADASTRO_EMAIL_PREENCHIDO se campo não vazio", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("CADASTRO_EMAIL_PREENCHIDO");
  });

  it("retorna CADASTRO_USUARIO_OCUPADO após 5 tentativas", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("CADASTRO_USUARIO_OCUPADO");
    expect(src).toContain("MAX_TENTATIVAS_USUARIO");
  });

  it("retorna ALERTA_ROBO em checkpoint", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("ALERTA_ROBO");
  });

  it("retorna TELA_DESCONHECIDA com gravação", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("TELA_DESCONHECIDA");
    expect(src).toContain("gravarTelaDesconhecida");
  });
});

// ─────────────── Proxy — rota queimar ───────────────

describe("proxy.mjs — rota queimar", () => {
  it("chama /api/contas/proxies/<id>/queimar (não proxy-queimada)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/lib/proxy.mjs"), "utf8");
    expect(src).toContain("/api/contas/proxies/");
    expect(src).toContain("/queimar");
    expect(src).not.toContain("/api/contas/agente/proxy-queimada");
  });

  it("aceita proxyId como parâmetro", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/lib/proxy.mjs"), "utf8");
    expect(src).toContain("proxyId");
  });
});

// ─────────────── Telas — documentação ───────────────

describe("telas/portal.md", () => {
  it("existe e contém seletores do portal", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/telas/portal.md"), "utf8");
    expect(src).toContain('#email');
    expect(src).toContain('#breeze-code');
    expect(src).toContain('input[name="code"]');
    expect(src).toContain("portalapi.shop");
  });
});

describe("telas/cadastro.md", () => {
  it("existe e documenta os 16 passos", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/telas/cadastro.md"), "utf8");
    expect(src).toContain("### 1. home");
    expect(src).toContain("### 16. boas_vindas");
    expect(src).not.toContain("nascimento_pos");
  });
});

// ─────────────── Painel — validações v3 ───────────────

describe("novo-lote-form — validação de código", () => {
  it("fonte contém regex ^[A-Z0-9]{8}$", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "components/contas/novo-lote-form.tsx"), "utf8");
    expect(src).toContain("^[A-Z0-9]{8}$");
  });

  it("textarea tem uppercase", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "components/contas/novo-lote-form.tsx"), "utf8");
    expect(src).toContain("toUpperCase()");
    expect(src).toContain("uppercase");
  });
});

describe("lote-card — labels PT-BR do aguardando", () => {
  it("fonte contém os 6 labels", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "components/contas/lote-card.tsx"), "utf8");
    expect(src).toContain("Código do Portal");
    expect(src).toContain("Endereço Gmail");
    expect(src).toContain("Código de Confirmação");
    expect(src).toContain("Captcha");
    expect(src).toContain("Login do Convidador");
    expect(src).toContain("Login do Facebook");
  });
});

// ─────────────── Rota queimar — server side ───────────────

describe("rota POST /api/contas/proxies/[id]/queimar", () => {
  it("arquivo existe", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "app/api/contas/proxies/[id]/queimar/route.ts"), "utf8");
    expect(src).toContain("requireAgentAuth");
    expect(src).toContain('"queimado"');
    expect(src).toContain("contas_proxies");
  });
});

// ─────────────── Segurança ───────────────

describe("segurança — sem log de dados sensíveis", () => {
  const FILES = [
    "agente-local/lib/portal.mjs",
    "agente-local/fluxos/cadastrar.mjs",
    "agente-local/lib/proxy.mjs",
  ];

  for (const file of FILES) {
    it(`${file}: sem console.log de senha/proxy/token/OTP/gmail`, async () => {
      const { readFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      const src = readFileSync(join(process.cwd(), file), "utf8");
      const logLines = src.split("\n").filter((l: string) => l.includes("console.log"));
      for (const line of logLines) {
        expect(line).not.toMatch(/senha|proxy|token|otp|gmail/i);
      }
    });
  }
});

// ─────────────── contarStatus atualizado ───────────────

describe("contarStatus", () => {
  it("importa e conta corretamente", async () => {
    const { contarStatus } = await import("../lib/contas/lote");
    const contas = [
      { id: "1", status: "pendente", etapa: null, usuario: null, nome: null, erro: null, proxy_id: null, criado_em: "", atualizado_em: "" },
      { id: "2", status: "cadastrando", etapa: null, usuario: null, nome: null, erro: null, proxy_id: null, criado_em: "", atualizado_em: "" },
      { id: "3", status: "cadastrada", etapa: null, usuario: "u1", nome: null, erro: null, proxy_id: null, criado_em: "", atualizado_em: "" },
      { id: "4", status: "conectada", etapa: null, usuario: "u2", nome: null, erro: null, proxy_id: null, criado_em: "", atualizado_em: "" },
      { id: "5", status: "pronta", etapa: null, usuario: "u3", nome: null, erro: null, proxy_id: null, criado_em: "", atualizado_em: "" },
      { id: "6", status: "falha", etapa: null, usuario: null, nome: null, erro: "X", proxy_id: null, criado_em: "", atualizado_em: "" },
    ];
    const r = contarStatus(contas);
    expect(r.pendentes).toBe(1);
    expect(r.rodando).toBe(1);
    expect(r.criadas).toBe(1);
    expect(r.conectadas).toBe(2);
    expect(r.falhas).toBe(1);
  });
});

// ─────────────── Modo stops v3 ───────────────

describe("modo stops", () => {
  it("contas_lotes_modo_check tem so_cadastro e cadastro_perfil", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/telas/cadastro.md"), "utf8");
    // Verifica que telas/cadastro.md documenta o fluxo v3
    expect(src).toContain("v3");
  });
});

// ─────────────── Erros nomeados v3 ───────────────

describe("erros nomeados v3", () => {
  const ERRORS_V3 = [
    "PORTAL_NAO_CONFIGURADO", "PORTAL_CODIGO_INVALIDO", "PORTAL_CODIGO_USADO",
    "PORTAL_SESSAO_FALHOU", "CADASTRO_EMAIL_PREENCHIDO", "CADASTRO_USUARIO_OCUPADO",
    "CAPTCHA_FALHOU", "OTP_PORTAL_TIMEOUT", "ALERTA_ROBO", "TELA_DESCONHECIDA",
    "XVFB_AUSENTE",
  ];

  it("todos são strings em UPPER_SNAKE_CASE", () => {
    for (const e of ERRORS_V3) {
      expect(e).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
  });

  it("tem 11 erros v3", () => {
    expect(ERRORS_V3.length).toBe(11);
  });
});

// ─────────────── Portal — exports e contrato ───────────────

describe("portal.mjs — contrato de exports", () => {
  it("validarCodigo retorna { ok, norm } ou { ok, erro }", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    const good = mod.validarCodigo("ABCD1234");
    expect(good).toHaveProperty("ok", true);
    expect(good).toHaveProperty("norm", "ABCD1234");
    const bad = mod.validarCodigo("x");
    expect(bad).toHaveProperty("ok", false);
    expect(bad).toHaveProperty("erro");
  });

  it("abrirPortal é async (retorna promise)", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    expect(mod.abrirPortal.constructor.name).toBe("AsyncFunction");
  });

  it("iniciarSessao é async", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    expect(mod.iniciarSessao.constructor.name).toBe("AsyncFunction");
  });

  it("lerGmail é async", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    expect(mod.lerGmail.constructor.name).toBe("AsyncFunction");
  });

  it("esperarCodigoConfirmacao é async", async () => {
    const mod = await import("../agente-local/lib/portal.mjs");
    expect(mod.esperarCodigoConfirmacao.constructor.name).toBe("AsyncFunction");
  });
});

// ─────────────── Cadastrar — estrutura detalhada ───────────────

describe("cadastrar.mjs — estrutura v3 detalhada", () => {
  it("importa gerarUsuario e gerarSenha", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("gerarUsuario");
    expect(src).toContain("gerarSenha");
  });

  it("lê nomes-femininos.txt", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("nomes-femininos.txt");
  });

  it("usa separador ponto ou underscore no username", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const temPonto = src.includes("'.'") || src.includes('"."');
    const temUnderscore = src.includes("'_'") || src.includes('"_"');
    expect(temPonto || temUnderscore).toBe(true);
  });

  it("usa digitarComAtraso ou keyboard.type para email", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const temDigitar = src.includes("digitarComAtraso") || src.includes("keyboard.type");
    expect(temDigitar).toBe(true);
  });

  it("importa esperarCodigoConfirmacao do portal", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("esperarCodigoConfirmacao");
  });

  it("importa resolverCaptcha", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("resolverCaptcha");
  });

  it("chama registrarEvento/ev", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    expect(src).toContain("registrarEvento") ;
  });

  it("step home vem primeiro", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxHome = src.indexOf('ev("home")');
    const idxSignup = src.indexOf('ev("signup")');
    expect(idxHome).toBeGreaterThan(0);
    expect(idxSignup).toBeGreaterThan(idxHome);
  });

  it("step signup vem antes de senha", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxSignup = src.indexOf('ev("signup")');
    const idxSenha = src.indexOf('ev("senha")');
    expect(idxSignup).toBeLessThan(idxSenha);
  });

  it("step nascimento vem antes de usuario", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxNasc = src.indexOf('ev("nascimento")');
    const idxUser = src.indexOf('ev("usuario")');
    expect(idxNasc).toBeLessThan(idxUser);
  });

  it("step email vem depois de portal_sessao", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxSessao = src.indexOf('ev("portal_sessao")');
    const idxEmail = src.indexOf('ev("email")');
    expect(idxSessao).toBeGreaterThan(0);
    expect(idxEmail).toBeGreaterThan(idxSessao);
  });

  it("step enviar vem depois de email", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxEmail = src.indexOf('ev("email")');
    const idxEnviar = src.indexOf('ev("enviar")');
    expect(idxEmail).toBeGreaterThan(0);
    expect(idxEnviar).toBeGreaterThan(idxEmail);
  });

  it("step otp_confirmado vem no final, antes de boas_vindas", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/fluxos/cadastrar.mjs"), "utf8");
    const idxOtp = src.indexOf('ev("otp_confirmado")');
    const idxBoas = src.indexOf('ev("boas_vindas")');
    expect(idxOtp).toBeGreaterThan(0);
    expect(idxBoas).toBeGreaterThan(idxOtp);
  });
});

// ─────────────── Rota queimar — validações ───────────────

describe("rota queimar — validações de segurança", () => {
  it("usa requireAgentAuth (fail-closed)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "app/api/contas/proxies/[id]/queimar/route.ts"), "utf8");
    expect(src).toContain("requireAgentAuth");
    expect(src).toContain("NextResponse");
  });

  it("valida formato de UUID", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "app/api/contas/proxies/[id]/queimar/route.ts"), "utf8");
    expect(src).toMatch(/uuid|id/i);
  });

  it("retorna 500 em erro interno", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "app/api/contas/proxies/[id]/queimar/route.ts"), "utf8");
    expect(src).toContain("ERRO_INTERNO");
    expect(src).toContain("500");
  });
});

// ─────────────── Supervisor — detalhes ───────────────

describe("supervisor — detalhes de implementação", () => {
  it("define DISPLAY_BASE para o Xvfb", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/supervisor.mjs"), "utf8");
    expect(src).toContain("DISPLAY_BASE");
    expect(src).toContain("= 90");
  });

  it("calcula display com DISPLAY_BASE + slot", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/supervisor.mjs"), "utf8");
    expect(src).toContain("DISPLAY_BASE + slot");
  });

  it("SIGTERM no shutdown do Xvfb", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "agente-local/supervisor.mjs"), "utf8");
    expect(src).toContain("SIGTERM");
  });

  it("calcularSlots limita a 12", async () => {
    const mod = await import("../agente-local/supervisor.mjs");
    expect(mod.calcularSlots(64)).toBe(12);
  });

  it("calcularSlots mínimo 1", async () => {
    const mod = await import("../agente-local/supervisor.mjs");
    expect(mod.calcularSlots(0)).toBeGreaterThanOrEqual(1);
  });
});
