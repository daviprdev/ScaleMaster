/**
 * worker.mjs — Executa um comando do SaaS numa conta.
 *
 * Recebe { kind, conta_id, payload } e o contexto { display, slot }.
 * Abre o perfil (patchright), roda o fluxo correspondente, fecha e reporta.
 */
import { abrirPerfil, fecharPerfil } from "./lib/perfil.mjs";
import { healthCheck } from "./lib/proxy.mjs";
import { registrarEvento } from "./lib/evento.mjs";
import { cadastrar } from "./fluxos/cadastrar.mjs";
import { configurarPerfil } from "./fluxos/perfil.mjs";
import { conectar } from "./fluxos/conectar.mjs";
import { aquecer } from "./fluxos/aquecer.mjs";
import { arquivarPerfil } from "./lib/arquivo.mjs";
import { log } from "./sync.mjs";

export async function executarComando(tarefa, ctx, { saasUrl, saasToken, dryRun = false }) {
  const { kind, conta_id, payload } = tarefa;
  const inicio = Date.now();

  log(`[worker] ${kind} conta ${conta_id.slice(0, 8)} no slot ${ctx.slot}`);

  let context = null;
  let page = null;

  try {
    // Abre o perfil com proxy e geo
    const perfil = await abrirPerfil({
      contaId: conta_id,
      proxy: payload.proxy,
      timezone: payload.timezone ?? "America/Sao_Paulo",
      locale: payload.locale ?? "pt-BR",
      geo: payload.geo ?? null,
      display: ctx.display,
    });
    context = perfil.context;
    page = perfil.page;

    // Health check da proxy antes de qualquer tela
    const hc = await healthCheck(page, { contaId: conta_id, saasUrl, saasToken });
    if (!hc.ok) {
      tarefa.passo = "health_check";
      tarefa.erro = hc.erro;
      await registrarEvento({
        contaId: conta_id,
        passo: "health_check_falhou",
        ms: Date.now() - inicio,
        saasUrl,
        saasToken,
      });
      throw new Error(hc.erro);
    }

    await registrarEvento({
      contaId: conta_id,
      passo: "health_check_ok",
      ms: Date.now() - inicio,
      saasUrl,
      saasToken,
    });

    if (dryRun) {
      // dry-run: abre IG, tira print da home, fecha
      await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
      tarefa.passo = "home";
      await registrarEvento({
        contaId: conta_id,
        passo: "home",
        ms: Date.now() - inicio,
        page,
        saasUrl,
        saasToken,
      });
      log(`[worker] dry-run ok para conta ${conta_id.slice(0, 8)} (${Date.now() - inicio}ms)`);
      tarefa.status = "done";
      tarefa.ms = Date.now() - inicio;
      return;
    }

    // Despacha para o fluxo correspondente
    switch (kind) {
      case "cadastrar": {
        const resultado = await cadastrar(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "cadastrar_fim";
        tarefa.ms = Date.now() - inicio;
        if (resultado.ok) {
          tarefa.status = "done";
          tarefa.resultado = resultado;
          log(`[worker] cadastro ok: ${resultado.usuario} (${tarefa.ms}ms)`);
        } else if (resultado.status === "aguardando_humano") {
          tarefa.status = "aguardando_humano";
          tarefa.erro = resultado.erro;
          tarefa.resultado = resultado;
        } else {
          tarefa.status = "falha";
          tarefa.erro = resultado.erro;
          tarefa.resultado = resultado;
        }
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "perfil": {
        const resultado = await configurarPerfil(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "perfil_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = resultado.ok ? "done" : "falha";
        tarefa.erro = resultado.erro ?? null;
        tarefa.resultado = resultado;
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "conectar": {
        const resultado = await conectar(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "conectar_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = resultado.ok ? "done" : "falha";
        tarefa.erro = resultado.erro ?? null;
        tarefa.resultado = resultado;
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "aquecer": {
        const resultado = await aquecer(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "aquecer_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = resultado.ok ? "done" : "falha";
        tarefa.erro = resultado.erro ?? null;
        tarefa.resultado = resultado;

        // se pronta (D+3), arquivar perfil
        if (resultado.pronta) {
          const arq = await arquivarPerfil({ contaId: conta_id, saasUrl, saasToken });
          tarefa.resultado.perfil_tar_url = arq.url;
        }

        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "excluir": {
        // excluir = arquivar (se tiver perfil) e marcar como excluída
        const arq = await arquivarPerfil({ contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "excluir_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = "done";
        tarefa.resultado = { perfil_tar_url: arq.url };
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      default:
        throw new Error(`Kind desconhecido: ${kind}`);
    }
  } finally {
    if (context) {
      await fecharPerfil(context, conta_id).catch((e) =>
        log(`[worker] erro ao fechar perfil ${conta_id.slice(0, 8)}: ${e.message}`)
      );
    }
  }
}

async function reportarResultado(tarefa, { saasUrl, saasToken }) {
  try {
    const body = {
      status: tarefa.status === "aguardando_humano" ? "aguardando_humano" : tarefa.status === "done" ? "done" : "falha",
      resultado: tarefa.resultado ?? null,
      erro: tarefa.erro ?? null,
    };

    await fetch(`${saasUrl}/api/contas/agente/comandos/${tarefa.id}/resultado`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${saasToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    log(`[worker] falha ao reportar resultado de ${tarefa.id}: ${e.message}`);
  }
}
