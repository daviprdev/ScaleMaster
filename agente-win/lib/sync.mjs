import { readdirSync } from "fs";

export async function syncComSaas(saasUrl, token, mediaDirs, maxContextos, log) {
  const media = [];
  for (const [pasta, dir] of [["story", mediaDirs.story], ["perfil", mediaDirs.perfil]]) {
    try {
      const files = readdirSync(dir).filter((f) => /\.(jpg|jpeg|png|mp4|webp)$/i.test(f)).sort();
      for (const f of files) media.push({ pasta, name: f });
    } catch {}
  }

  try {
    await fetch(`${saasUrl}/api/ads/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        engine: "browser",
        capacidade: { maxContextos },
        media,
      }),
    });
  } catch (err) {
    log("sync_erro", err.message.slice(0, 80));
  }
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
        if (perfil.jobStatus === "queued") {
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

export async function enviarDadosConta(saasUrl, token, perfilId, dados) {
  try {
    await fetch(`${saasUrl}/api/ads/contas/${perfilId}/dados`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(dados),
    });
  } catch {}
}
