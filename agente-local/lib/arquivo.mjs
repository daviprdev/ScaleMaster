/**
 * arquivo.mjs — Arquiva perfil em tar, upload no Storage, apaga diretório, libera proxy.
 *
 * tar de Cookies, Local Storage, IndexedDB → contas-perfis/<conta_id>.tar.gz
 * Apaga o diretório do perfil e marca proxy como livre.
 */
import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { diretorioPerfil } from "./perfil.mjs";
import { log } from "../sync.mjs";

export async function arquivarPerfil({ contaId, saasUrl, saasToken }) {
  const perfilDir = diretorioPerfil(contaId);

  if (!existsSync(perfilDir)) {
    log(`[arquivo] perfil ${contaId.slice(0, 8)} não existe, nada a arquivar`);
    return { ok: true, url: null };
  }

  const tarName = `${contaId}.tar.gz`;
  const tarPath = path.join(path.dirname(perfilDir), tarName);

  try {
    // criar tar dos dados essenciais
    const dirs = ["Default/Cookies", "Default/Local Storage", "Default/IndexedDB", "Default/Session Storage"]
      .filter((d) => existsSync(path.join(perfilDir, d)))
      .map((d) => `"${d}"`);

    if (dirs.length === 0) {
      // se não tem os subdiretórios padrão, pegar tudo
      execSync(`tar czf "${tarPath}" -C "${perfilDir}" .`, { timeout: 60_000 });
    } else {
      execSync(`tar czf "${tarPath}" -C "${perfilDir}" ${dirs.join(" ")}`, { timeout: 60_000 });
    }

    log(`[arquivo] tar criado: ${tarPath}`);
  } catch (e) {
    log(`[arquivo] tar falhou para ${contaId.slice(0, 8)}: ${e.message}`);
    return { ok: false, erro: e.message };
  }

  // upload no SaaS (que salva no Storage)
  let url = null;
  try {
    const { readFileSync } = await import("node:fs");
    const tarBuffer = readFileSync(tarPath);

    const res = await fetch(`${saasUrl}/api/contas/agente/prints`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${saasToken}`,
        "Content-Type": "application/gzip",
        "X-Print-Path": `perfis/${tarName}`,
      },
      body: tarBuffer,
      signal: AbortSignal.timeout(60_000),
    });

    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      url = data.url ?? null;
      log(`[arquivo] upload ok: ${url}`);
    } else {
      log(`[arquivo] upload falhou: ${res.status}`);
    }
  } catch (e) {
    log(`[arquivo] upload exceção: ${e.message}`);
  }

  // apagar tar local
  try {
    rmSync(tarPath, { force: true });
  } catch {}

  // apagar diretório do perfil
  try {
    rmSync(perfilDir, { recursive: true, force: true });
    log(`[arquivo] perfil ${contaId.slice(0, 8)} apagado do disco`);
  } catch (e) {
    log(`[arquivo] falha ao apagar perfil ${contaId.slice(0, 8)}: ${e.message}`);
  }

  return { ok: true, url };
}
