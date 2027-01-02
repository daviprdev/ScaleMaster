"use client";

import * as React from "react";
import { Film } from "lucide-react";
import { cn } from "@/lib/utils";
import { loadStill, readyStill } from "@/lib/video-still";
import { VideoThumb } from "@/components/ui/video-thumb";

/**
 * As miniaturas observam o corpo rolável do painel (não a janela), então a
 * margem de pré-carga funciona dentro da janela do Raio-X.
 */
export const ScrollRootContext = React.createContext<HTMLElement | null>(null);

function useNearViewport<T extends HTMLElement>(rootMargin = "200px 0px") {
  const root = React.useContext(ScrollRootContext);
  const ref = React.useRef<T>(null);
  const [near, setNear] = React.useState(false);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => setNear(entries[entries.length - 1].isIntersecting),
      // Fora do Raio-X quem rola é o <main> do dashboard.
      { root: root ?? el.closest("main"), rootMargin, threshold: 0 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [root, rootMargin]);

  return { ref, near };
}

/**
 * Miniatura 9:16: um quadro do vídeo como imagem, gerado perto da área visível
 * (lib/video-still). Se o navegador não gerar a imagem, usa o <video>, montado
 * só enquanto está perto. Sem URL ou com erro, mostra o ícone.
 */
export function LazyThumb(props: { src: string | null; label: string; className?: string }) {
  // Vídeo trocado: recomeça do zero.
  return <Thumb key={props.src} {...props} />;
}

function Thumb({ src, label, className }: { src: string | null; label: string; className?: string }) {
  const { ref, near } = useNearViewport<HTMLDivElement>();
  const [still, setStill] = React.useState(() => readyStill(src));
  const [useVideo, setUseVideo] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!near || !src || still || useVideo) return;
    const abort = new AbortController();
    void loadStill(src, abort.signal).then((url) => {
      if (abort.signal.aborted) return;
      if (url) setStill(url);
      else setUseVideo(true);
    });
    return () => abort.abort();
  }, [near, src, still, useVideo]);

  const fill = "absolute inset-0 h-full w-full object-cover";
  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className={cn("relative aspect-[9/16] w-full overflow-hidden rounded-lg bg-surface-hover", className)}
    >
      {still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={still} alt="" decoding="async" className={fill} />
      ) : useVideo && near && src && !failed ? (
        <VideoThumb src={src} className={fill} onError={() => setFailed(true)} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-ink-3">
          <Film size={18} strokeWidth={1.5} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
