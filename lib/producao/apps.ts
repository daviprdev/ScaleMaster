import type { AppMeta, ModoApp } from "./types";

/**
 * Regras do app Meta da aba Produção (10/12). Puro: roda no navegador, nas rotas e nos testes.
 *
 * - modo: dado do cadastro, nunca suposição. dev = `convite` e `aceitar` obrigatórios; live = dispensados.
 * - limite de testers: app com contas_conectadas >= limite_testers sai do select do lote.
 * - link_add: só o link permanente https://scalemaster.tech/add/<token>; encurtador bloqueia o cadastro.
 */

export const LIMITE_TESTERS_PADRAO = 25;
export const LINK_ADD_RE = /^https:\/\/scalemaster\.tech\/add\/[A-Za-z0-9_-]{8,120}$/;
const ENCURTADORES = /(^|\.)(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|is\.gd|ow\.ly|rebrand\.ly|shorturl\.at|s\.id|tiny\.cc|bl\.ink|linktr\.ee|encurtador\.com\.br|abre\.ai|l\.ead\.me)$/i;

export const MODOS_APP: ReadonlyArray<ModoApp> = ["dev", "live"];

export function modoDoApp(valor: unknown): ModoApp {
  return valor === "live" ? "live" : "dev";
}

/** null = link aceito; senão a mensagem que bloqueia o cadastro do app. */
export function validarLinkAdd(link: string): string | null {
  const valor = String(link ?? "").trim();
  let host = "";
  try {
    host = new URL(valor).hostname;
  } catch {
    return "Link inválido: use o link permanente https://scalemaster.tech/add/<token>.";
  }
  if (ENCURTADORES.test(host)) return `Link de encurtador (${host}) não é aceito: use o link permanente https://scalemaster.tech/add/<token>.`;
  if (!LINK_ADD_RE.test(valor)) return "Só o link permanente https://scalemaster.tech/add/<token> é aceito.";
  return null;
}

export function limiteValido(valor: unknown): number | null {
  const n = typeof valor === "number" ? valor : Number(String(valor ?? "").trim());
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : null;
}

export function appNoLimite(app: Pick<AppMeta, "contasConectadas" | "limiteTesters">): boolean {
  return app.contasConectadas >= app.limiteTesters;
}

/** Vagas de tester que sobram no app. */
export function vagasDoApp(app: Pick<AppMeta, "contasConectadas" | "limiteTesters">): number {
  return Math.max(0, app.limiteTesters - app.contasConectadas);
}

/** Apps que entram no select do lote: ativos e abaixo do limite. Os no limite voltam à parte, para o aviso. */
export function appsDoLote(apps: ReadonlyArray<AppMeta>): { disponiveis: AppMeta[]; noLimite: AppMeta[] } {
  const ativos = apps.filter((a) => a.ativo);
  return { disponiveis: ativos.filter((a) => !appNoLimite(a)), noLimite: ativos.filter((a) => appNoLimite(a)) };
}

/** Rótulo do app no select: nome + modo + uso. */
export function rotuloDoApp(app: Pick<AppMeta, "nome" | "modo" | "contasConectadas" | "limiteTesters">): string {
  return `${app.nome} · ${app.modo === "live" ? "Live" : "Dev"} · ${app.contasConectadas}/${app.limiteTesters}`;
}
