import { convidarTestador } from "../lib/otp.mjs";

/**
 * Convidar o @ da conta como testador de um app Meta, pelo navegador do
 * operador (Playwright com perfil persistente próprio — igual ao portal de
 * OTP). Não tem conta nenhuma: é uma automação de app do dono. Timeout 90 s
 * (OPERADOR_TIMEOUT). Devolve { resultado, print } onde `print` é o caminho do
 * screenshot da página de confirmação; um erro nomeado (`OTP_LAYOUT`, sessão
 * do painel caiu, etc.) marca a etapa `convite` como falha e o job para.
 *
 * Roda na "instância" -1 (a VPS em si): não toca em container de conta nenhuma.
 * O chamador (fluxos/nova-conta.mjs, etapa `convite`) passa `{ appId, usuario }`.
 */
export default {
  nome: "meta-convite",
  rotulo: "Convidar o @ como testador (Meta)",
  descricao: "Pelo navegador do operador, adiciona o @ da conta como testador do app Meta e confirma. Resultado inclui o screenshot da página.",
  semInstancia: true,

  async rodar({ params, log }) {
    const appId = String(params?.appId ?? "").trim();
    const usuario = String(params?.usuario ?? "").trim();
    if (!appId || !usuario) throw new Error("meta-convite: faltou appId ou usuario (@).");
    log(`meta-convite: app ${appId} + @${usuario}`);
    const r = await convidarTestador({ appId, usuario, timeoutMs: 90_000, log });
    return r;
  },
};
