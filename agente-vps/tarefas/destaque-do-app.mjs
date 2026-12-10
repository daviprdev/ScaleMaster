import { publicarDestaqueDoApp } from "../lib/otp.mjs";

/**
 * Refazer destaque do app (item C, 10/12): pelo navegador do operador, na conta hospedeira do app
 * (`perfil`), publica o story com sticker de link para `link` (link permanente /add/<token>) e o põe
 * no destaque `nomeDestaque`. Print por passo em /opt/scalemaster/otp/prints/destaque-*.png.
 * Enfileirada pelo botão "Refazer destaque" do card do app (POST /api/producao/apps/destaque).
 * Roda na "instância" -1: não toca em container nenhum.
 */
export default {
  nome: "destaque-do-app",
  rotulo: "Refazer o destaque do app Meta",
  descricao: "Na conta hospedeira do app, publica um story com o sticker do link /add/<token> e cria (ou completa) o destaque com o nome configurado.",
  semInstancia: true,

  async rodar({ params, log }) {
    const perfil = String(params?.perfil ?? "").trim();
    const nomeDestaque = String(params?.nomeDestaque ?? "").trim();
    const link = String(params?.link ?? "").trim();
    if (!perfil || !nomeDestaque || !link) throw new Error("destaque-do-app: faltou perfil, nomeDestaque ou link.");
    log(`destaque-do-app: @${perfil} · "${nomeDestaque}" · ${link}`);
    return await publicarDestaqueDoApp({ perfil, nomeDestaque, link, log });
  },
};
