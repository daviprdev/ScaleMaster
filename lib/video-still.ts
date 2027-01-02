/**
 * Capa de vídeo como imagem (só no navegador).
 *
 * Um <video> por linha de lista trava a página: cada um é um player aberto, e o
 * navegador tem limite deles. Aqui um player temporário lê um quadro, vira um
 * JPEG pequeno e é fechado; o JPEG fica guardado no aparelho (Cache API), então
 * na próxima visita a capa nem baixa o vídeo.
 */

/** decisão: sem limpeza por vídeo apagado (uns 10 KB por capa); mudar o formato = trocar o nome. */
const CACHE_NAME = "capas-v1";
const WIDTH = 160;
/** Players abertos ao mesmo tempo. */
const MAX_PLAYERS = 3;
const TIMEOUT_MS = 15_000;

const ready = new Map<string, string>();

interface Job {
  src: string;
  signal: AbortSignal;
  done: (url: string | null) => void;
}
const waiting: Job[] = [];
let running = 0;

/** Capa já pronta nesta visita. */
export function readyStill(src: string | null): string | null {
  return (src && ready.get(src)) || null;
}

/** URL da capa; null quando o navegador não conseguiu gerar ou o pedido foi cancelado. */
export function loadStill(src: string, signal: AbortSignal): Promise<string | null> {
  const known = ready.get(src);
  if (known) return Promise.resolve(known);
  return new Promise((done) => {
    waiting.push({ src, signal, done });
    next();
  });
}

function next() {
  while (running < MAX_PLAYERS && waiting.length) {
    const job = waiting.shift()!;
    if (job.signal.aborted) {
      job.done(null);
      continue;
    }
    running++;
    void make(job)
      .catch(() => null)
      .then((url) => {
        running--;
        job.done(url);
        next();
      });
  }
}

async function make({ src, signal }: Job): Promise<string | null> {
  const known = ready.get(src);
  if (known) return known;
  // Cache API não existe em janela sem HTTPS e pode estar bloqueada: segue sem guardar.
  const cache = typeof caches === "undefined" ? null : await caches.open(CACHE_NAME).catch(() => null);
  const saved = await cache?.match(src).catch(() => undefined);
  const blob = saved ? await saved.blob() : await captureFrame(src, signal);
  if (!blob) return null;
  if (!saved) await cache?.put(src, new Response(blob)).catch(() => undefined);
  const url = URL.createObjectURL(blob);
  ready.set(src, url);
  return url;
}

function captureFrame(src: string, signal: AbortSignal): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const video = document.createElement("video");
    const finish = (blob: Blob | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      video.onloadedmetadata = video.onseeked = video.onerror = null;
      // Solta o player e interrompe o download do resto do vídeo.
      video.removeAttribute("src");
      video.load();
      resolve(blob);
    };
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, TIMEOUT_MS);
    signal.addEventListener("abort", cancel);

    // Sem crossOrigin o canvas não deixa ler a imagem (o Storage responde com CORS aberto).
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.onerror = cancel;
    // O quadro 0 às vezes é preto.
    video.onloadedmetadata = () => {
      video.currentTime = Number.isFinite(video.duration) ? Math.min(0.1, video.duration / 2) : 0.1;
    };
    video.onseeked = () => {
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = Math.round((WIDTH * video.videoHeight) / video.videoWidth) || 0;
      const ctx = canvas.getContext("2d");
      if (!ctx || !canvas.height) return finish(null);
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(finish, "image/jpeg", 0.75);
      } catch {
        finish(null);
      }
    };
    video.src = src;
  });
}
