"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ImageOff } from "lucide-react";
import "yet-another-react-lightbox/styles.css";

const Lightbox = dynamic(() => import("yet-another-react-lightbox"), {
  ssr: false,
});

export function MediaLightbox({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  const [errored, setErrored] = useState(false);

  // A mídia pode ter sido evictada do cache do gateway (ou o gateway ter
  // reiniciado) desde que a mensagem chegou — sem isto, o browser mostrava o
  // ícone de imagem quebrada do sistema em vez de um aviso compreensível.
  if (errored) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 text-navy-100/70">
        <ImageOff className="h-4 w-4 shrink-0" />
        <span className="text-xs italic">Imagem indisponível</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block max-w-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        aria-label={`Ampliar ${alt}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setErrored(true)}
          className="max-h-72 max-w-full rounded-lg object-contain"
        />
      </button>
      {open && (
        <Lightbox
          open
          close={() => setOpen(false)}
          slides={[{ src, alt }]}
          carousel={{ finite: true }}
          controller={{ closeOnBackdropClick: true }}
          render={{ buttonPrev: () => null, buttonNext: () => null }}
        />
      )}
    </>
  );
}
