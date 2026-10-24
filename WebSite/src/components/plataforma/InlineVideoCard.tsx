"use client";

import { useState } from "react";
import Image from "next/image";
import { Play } from "lucide-react";
import { isEmbedVideoUrl } from "@backend/lib/shared/url";

/**
 * Card de vídeo "clique para reproduzir": mostra só a imagem de poster até o
 * clique — o vídeo (gravação real da plataforma, alguns MB, local ou
 * configurada pelo painel em Comercial > Website) nunca carrega sem essa
 * ação explícita. Mesmo princípio de custo de carregamento do <VideoDemo />
 * (iframe só monta ao abrir o modal), aplicado inline em vez de modal — o
 * vídeo toca no próprio lugar da seção, mantendo o contexto do texto ao
 * lado. `videoSrc` aceita tanto um arquivo direto (.mp4, local ou externo)
 * quanto um embed do YouTube/Vimeo — só o formato de player muda.
 */
export function InlineVideoCard({
  videoSrc,
  posterSrc,
  alt,
  className,
}: {
  videoSrc: string;
  posterSrc: string;
  alt: string;
  className?: string;
}) {
  const [playing, setPlaying] = useState(false);

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden rounded-2xl border border-gray-200 bg-navy-950 shadow-lg ${className ?? ""}`}
    >
      {playing && isEmbedVideoUrl(videoSrc) ? (
        <iframe
          src={videoSrc}
          title={alt}
          allow="autoplay; fullscreen"
          allowFullScreen
          className="h-full w-full"
        />
      ) : playing ? (
        <video
          src={videoSrc}
          controls
          autoPlay
          playsInline
          className="h-full w-full object-cover"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label={`Reproduzir: ${alt}`}
          className="group relative block h-full w-full"
        >
          <Image
            src={posterSrc}
            alt={alt}
            fill
            sizes="(max-width: 768px) 100vw, 40rem"
            className="object-cover object-top transition-transform duration-500 group-hover:scale-105"
          />
          <span className="absolute inset-0 bg-gradient-to-t from-navy-950/70 via-navy-950/10 to-transparent" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-white/90 shadow-xl transition-transform duration-300 group-hover:scale-110">
              <Play
                className="ml-1 h-6 w-6 text-navy-900"
                fill="currentColor"
              />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}
