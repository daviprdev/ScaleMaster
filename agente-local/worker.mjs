/**
 * worker.mjs — Executa um comando do SaaS numa conta.
 *
 * Recebe { kind, conta_id, payload } e o contexto { display, slot }.
 * Abre o perfil (patchright), roda o fluxo correspondente, fecha e reporta.
 * aguardando_humano: mantém browser aberto, poll de resposta a cada 2s.
 */
import { abrirPerfil, fecharPerfil } from "./lib/perfil.mjs";
import { healthCheck } from "./lib/proxy.mjs";
import { registrarEvento } from "./lib/evento.mjs";
import { cadastrar } from "./fluxos/cadastrar.mjs";
import { configurarPerfil } from "./fluxos/perfil.mjs";
import { convidar } from "./fluxos/convidar.mjs";
import { aceitarConvite } from "./fluxos/aceitar.mjs";
import { oauth } from "./fluxos/oauth.mjs";
import { aquecer } from "./fluxos/aquecer.mjs";
import { arquivarPerfil } from "./lib/arquivo.mjs";
import { log } from "./sync.mjs";

const HUMANO_TIMEOUT_MS = Number(process.env.AGENTE_HUMANO_TIMEOUT_MS) || 600_000;
const HUMANO_POLL_MS = 2_000;

export async function executarComando(tarefa, ctx, { saasUrl, saasToken, dryRun = false }) {
  const { kind, conta_id, payload } = tarefa;
  const inicio = Date.now();

  log(`[worker] ${kind} conta ${conta_id.slice(0, 8)} no slot ${ctx.slot}`);

  let context = null;
  let page = null;
  let manterAberto = false;

  try {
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
          tarefa.aguardando = resultado.aguardando ?? "captcha";
          tarefa.erro = resultado.erro;
          tarefa.resultado = resultado;
          await reportarResultado(tarefa, { saasUrl, saasToken });
          manterAberto = true;
          const resposta = await aguardarRespostaHumana(tarefa, page, { saasUrl, saasToken });
          if (resposta) {
            tarefa.status = "done";
            tarefa.resultado = { ...resultado, resposta_humana: resposta };
          } else {
            tarefa.status = "falha";
            tarefa.erro = "HUMANO_TIMEOUT";
          }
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
      case "convidar": {
        const resultado = await convidar(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "convidar_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = resultado.ok ? "done" : "falha";
        tarefa.erro = resultado.erro ?? null;
        tarefa.resultado = resultado;
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "aceitar_convite": {
        const resultado = await aceitarConvite(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "aceitar_fim";
        tarefa.ms = Date.now() - inicio;
        tarefa.status = resultado.ok ? "done" : "falha";
        tarefa.erro = resultado.erro ?? null;
        tarefa.resultado = resultado;
        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "oauth": {
        const resultado = await oauth(page, payload, { contaId: conta_id, saasUrl, saasToken });
        tarefa.passo = "oauth_fim";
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

        if (resultado.pronta) {
          const arq = await arquivarPerfil({ contaId: conta_id, saasUrl, saasToken });
          tarefa.resultado.perfil_tar_url = arq.url;
        }

        await reportarResultado(tarefa, { saasUrl, saasToken });
        return;
      }
      case "excluir": {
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
    if (context && !manterAberto) {
      await fecharPerfil(context, conta_id).catch((e) =>
        log(`[worker] erro ao fechar perfil ${conta_id.slice(0, 8)}: ${e.message}`)
      );
    }
  }
}

async function aguardarRespostaHumana(tarefa, page, { saasUrl, saasToken }) {
  const inicio = Date.now();
  log(`[worker] aguardando resposta humana para ${tarefa.id} (timeout ${HUMANO_TIMEOUT_MS / 1000}s)`);

  while (Date.now() - inicio < HUMANO_TIMEOUT_MS) {
    await sleep(HUMANO_POLL_MS);

    try {
      const res = await fetch(`${saasUrl}/api/contas/agente/sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${saasToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          agente_id: process.env.SCALEMASTER_AGENT_ID,
          versao: "0.2.0",
          slots: 1,
          capacidade: { livre_mb: 0, vcpu: 1, disco_livre_gb: 999, em_espera: 1 },
          tarefas: [{ id: tarefa.id, status: "aguardando_humano" }],
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (res.ok) {
        const data = await res.json();
        const respostas = data.respostas ?? [];
        const minha = respostas.find((r) => r.id === tarefa.id);
        if (minha?.resposta) {
          log(`[worker] resposta humana recebida para ${tarefa.id}`);
          return minha.resposta;
        }
      }
    } catch {
      // erro de rede, segue tentando
    }
  }

  log(`[worker] timeout aguardando humano para ${tarefa.id}`);
  return null;
}

async function reportarResultado(tarefa, { saasUrl, saasToken }) {
  try {
    const body = {
      status: tarefa.status,
      resultado: tarefa.resultado ?? null,
      erro: tarefa.erro ?? null,
      aguardando: tarefa.aguardando ?? null,
      print_url: tarefa.resultado?.print_url ?? null,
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
