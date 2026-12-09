import * as imapLib from "../lib/imap.mjs";
import * as mailtmLib from "../lib/mailtm.mjs";
import * as otpLib from "../lib/otp.mjs";
import { esperar } from "../lib/processo.mjs";

/**
 * A caixa de e-mail da conta, por provedor (input.provedorEmail):
 *   imap   — conta.email + imap.{host,porta,senha} (padrão das contas antigas)
 *   portal — conta.email = LINK do portal, imap.senha = CÓDIGO de resgate; a
 *            sessão (20 min) abre só na hora de digitar o endereço no Instagram
 *   mailtm — conta.email + imap.senha na API do mail.tm
 *   manual — nada automático: o código é pedido na aba
 *
 * Interface: endereco() → e-mail a digitar (null = não conseguiu, pergunte ao
 * dono); esperarCodigo({ desde, log }) → código ou null (null = pergunte na
 * aba); fechar() — sempre, inclusive em erro. Qualquer falha de provedor vira
 * null + log, nunca derruba o job.
 */

export const PROVEDORES = ["portal", "mailtm", "imap", "manual"];
/** Código do portal já resgatado com sessão vencida (ou OTP já recebido): a conta para, o container desliga, o card pede código novo. Igual a lib/emulador/jobs.ts. */
export const CODIGO_VENCIDO = "Código do portal vencido: edite a conta com um código novo";
export const SESSAO_PORTAL_MS = 20 * 60_000;

function erroCodigoVencido(motivo) {
  const e = new Error(CODIGO_VENCIDO);
  e.semPrefixo = true;
  // decisão: container desliga também aqui (não segura proxy esperando código novo); o Continuar liga de novo.
  e.motivo = motivo;
  return e;
}

export function provedorDe(input) {
  const p = String(input?.provedorEmail ?? "").toLowerCase();
  return PROVEDORES.includes(p) ? p : "imap";
}

/** Descrição curta da caixa para a etapa `email` e para os logs (sem segredo). */
export function descricaoCaixa(input) {
  const p = provedorDe(input);
  if (p === "portal") return `portal ${input?.portalLink ?? input?.conta?.email ?? ""} (código ${otpLib.mascararCodigo?.(input?.portalCodigo ?? input?.imap?.senha) ?? "***"})`;
  if (p === "mailtm") return `mail.tm ${input?.conta?.email ?? ""}`;
  if (p === "manual") return `manual (${input?.conta?.email ?? ""})`;
  return `${input?.imap?.host ?? ""}:${input?.imap?.porta || 993} (${input?.conta?.email ?? ""})`;
}

/**
 * Etapa `email`: prova que a caixa responde sem gastar nada. IMAP e mail.tm
 * fazem login; portal só confere que o link mostra o form de resgate (a sessão
 * de 20 min não abre aqui); manual não faz nada.
 */
/**
 * @param {any} input
 * @param {{ portal?: any, imap?: any, mailtm?: any }} [deps] módulos injetáveis (testes)
 */
export async function conferirCaixa(input, { imap = imapLib, mailtm = mailtmLib } = {}) {
  const p = provedorDe(input);
  const conta = input?.conta ?? {};
  const cred = input?.imap ?? {};
  if (p === "manual") return `manual: o código será pedido na aba (${conta.email})`;
  if (p === "portal") {
    const link = input?.portalLink ?? conta.email;
    const codigo = input?.portalCodigo ?? cred.senha;
    if (!link || !codigo) throw new Error("Essa conta veio sem o link do portal ou sem o código de resgate.");
    if (!otpLib.disponivel()) throw new Error("Playwright não instalado nesta VPS: o navegador do OTP é obrigatório para o portal.");
    // Sessão viva no navegador do OTP: retoma sem resgatar de novo.
    const viva = otpLib.sessaoViva();
    if (viva) return `sessão do OTP em uso até ${new Date(viva.expiraEm).toISOString().slice(11, 16)} UTC; retoma sem resgatar`;
    return `navegador do OTP pronto (código ${codigo.slice(0, 3)}***); o resgate abre na hora do cadastro`;
  }
  if (p === "mailtm") {
    if (!conta.email || !cred.senha) throw new Error("Essa conta veio sem o endereço ou a senha do mail.tm.");
    await mailtm.testarLogin({ email: conta.email, senha: cred.senha });
    return `mail.tm ${conta.email} ok`;
  }
  if (!cred.host || !cred.senha) throw new Error("Essa conta veio sem os dados do IMAP.");
  await imap.testarLogin({ host: cred.host, porta: cred.porta || 993, usuario: cred.usuario || conta.email, senha: cred.senha });
  return `${cred.host}:${cred.porta || 993} ok`;
}

/**
 * A caixa viva durante o cadastro (fluxos/cadastro.mjs). `log` recebe só texto sem segredo.
 * @param {any} input
 * `aoResgatar({ resgatadoEm, expiraEm, email })` avisa a cada sessão nova do portal (resgate ou Reactivate): vai para o input_enc.
 * @param {any} input
 * @param {{ log?: (m: string) => void, portal?: any, imap?: any, mailtm?: any, aoResgatar?: (p: { resgatadoEm: string, expiraEm: string, email: string|null }) => void, esperaPortalMs?: number }} [deps]
 */
export function criarCaixa(input, { log = () => {}, imap = imapLib, mailtm = mailtmLib, aoResgatar = () => {} } = {}) {
  const p = provedorDe(input);
  const conta = input?.conta ?? {};
  const cred = input?.imap ?? {};

  if (p === "portal") {
    // Navegador do OTP (lib/otp.mjs): resgatar abre o link com o código e guarda { email, expiraEm };
    // otp() lê o código do Instagram na caixa aberta. Sem Playwright = falha nomeada (fallback: o card pede).
    const link = String(input?.portalLink ?? conta.email ?? "");
    const codigo = String(input?.portalCodigo ?? cred.senha ?? "");
    let endereco = null;
    return {
      provedor: p,
      get email() {
        return endereco ?? otpLib.sessaoViva()?.email ?? null;
      },
      async endereco() {
        this.ultimoErro = null;
        try {
          endereco = await otpLib.resgatar({ link, codigo, log });
          aoResgatar({ resgatadoEm: new Date().toISOString(), expiraEm: new Date(Date.now() + SESSAO_PORTAL_MS).toISOString(), email: endereco });
          return endereco;
        } catch (e) {
          log(`otp não resgatou o endereço: ${e.message}`);
          this.ultimoErro = e.message;
          if (e.message === otpLib.OTP_DESLOGADO) throw erroCodigoVencido("código de resgate recusado pelo portal");
          return null;
        }
      },
      async novoEndereco() {
        // O navegador do OTP não tem Reactivate próprio: um novo resgate com o mesmo código vira e-mail novo quando o portal permite.
        otpLib.encerrar();
        return this.endereco();
      },
      async esperarCodigo({ timeoutMs = 600_000 } = {}) {
        try {
          const otp = await otpLib.otp({ link, timeoutMs, log });
          return otp;
        } catch (e) {
          log(`otp não trouxe o código: ${e.message}`);
          this.ultimoErro = e.message;
          return null;
        }
      },
      async fechar() {},
    };
  }

  if (p === "mailtm") {
    return {
      provedor: p,
      email: conta.email ?? null,
      async endereco() {
        return conta.email ?? null;
      },
      async esperarCodigo({ desde = Date.now() - 60_000, timeoutMs = 180_000 } = {}) {
        try {
          log(`esperando o código em ${conta.email} (mail.tm)`);
          return await mailtm.esperarCodigo({ email: conta.email, senha: cred.senha, desde, timeoutMs, log });
        } catch (e) {
          log(`mail.tm falhou: ${e.message}`);
          return null;
        }
      },
      async fechar() {},
    };
  }

  if (p === "manual") {
    return {
      provedor: p,
      email: conta.email ?? null,
      async endereco() {
        return conta.email ?? null;
      },
      async esperarCodigo() {
        return null;
      },
      async fechar() {},
    };
  }

  const temImap = !!(cred.host && cred.senha);
  return {
    provedor: "imap",
    email: conta.email ?? null,
    async endereco() {
      return conta.email ?? null;
    },
    async esperarCodigo({ desde = Date.now() - 60_000, timeoutMs = 180_000 } = {}) {
      if (!temImap) return null;
      try {
        log(`esperando o código em ${conta.email} (IMAP)`);
        return await imap.esperarCodigo({ host: cred.host, porta: cred.porta || 993, email: cred.usuario || conta.email, senha: cred.senha, desde, timeoutMs, log });
      } catch (e) {
        log(`IMAP falhou: ${e.message}`);
        return null;
      }
    },
    async fechar() {},
  };
}
