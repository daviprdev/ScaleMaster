import { readdirSync } from "fs";

export async function syncComSaas(saasUrl, token, mediaDirs, maxContextos, log, extraInfo = {}) {
  const media = [];
  for (const [pasta, dir] of [["story", mediaDirs.story], ["perfil", mediaDirs.perfil]]) {
    try {
      const files = readdirSync(dir).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
      for (const f of files) media.push({ pasta, name: f });
    } catch {}
  }

  try {
    const res = await fetch(`${saasUrl}/api/ads/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        engine: "browser-vps",
        capacidade: { maxContextos },
        media,
        ...extraInfo,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    log("sync_erro", err.message.slice(0, 80));
  }
  return {};
}

export async function fetchJobs(saasUrl, token) {
  try {
    const res = await fetch(`${saasUrl}/api/ads`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const jobs = [];
    for (const lote of data.lotes ?? []) {
      for (const perfil of lote.perfis ?? []) {
        if (perfil.jobStatus === "queued" && perfil.jobKind === "vps-conta") {
          jobs.push({ jobId: perfil.jobId, perfilId: perfil.id, lote });
        }
      }
    }
    return jobs;
  } catch {
    return [];
  }
}

export async function updateStatus(saasUrl, token, perfilId, status, motivo = null, username = null) {
  try {
    const body = { status };
    if (motivo) body.motivo = motivo;
    if (username) body.username = username;
    await fetch(`${saasUrl}/api/ads/contas/${perfilId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {}
}

export async function sendProxyTestResults(saasUrl, token, testId, results) {
  try {
    await fetch(`${saasUrl}/api/ads/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        engine: "browser-vps",
        proxyTestId: testId,
        proxyTestResults: results,
      }),
    });
  } catch {}
}

export async function enviarDadosConta(saasUrl, token, perfilId, dados) {
  try {
    await fetch(`${saasUrl}/api/ads/contas/${perfilId}/dados`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(dados),
    });
  } catch {}
}

export async function pedirConvite(saasUrl, token, perfilId) {
  try {
    const res = await fetch(`${saasUrl}/api/ads/contas/${perfilId}/convite`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function waitContinue(saasUrl, token, jobId, timeoutMs) {
  const dl = Date.now() + timeoutMs;
  while (Date.now() < dl) {
    try {
      const res = await fetch(`${saasUrl}/api/ads/jobs/${jobId}/reply`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.reply === "continuar") return true;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}
