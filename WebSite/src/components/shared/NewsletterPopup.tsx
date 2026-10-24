"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { claimNewsletterPopup } from "@backend/lib/newsletter/popup-storage";

/** Formulário de inscrição da newsletter (Hostinger Reach). */
const REACH_FORM_ID = "ca1bef31-9f04-4b5c-9248-28ca99e38464";
const REACH_EMBED_SRC = "https://cdn-reach.hostinger.com/js/embed.js";
/** Espera antes de abrir, para o visitante ver a página (e o banner de cookies) primeiro. */
const SHOW_DELAY_MS = 5000;

/**
 * Popup de inscrição na newsletter. Abre uma única vez por navegador
 * (`claimNewsletterPopup`, lembrado por 365 dias) e carrega o script do Reach
 * só quando abre — quem já viu ou fechou nunca baixa o script de terceiro.
 */
export function NewsletterPopup() {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      let storage: Storage | null = null;
      try {
        storage = window.localStorage;
      } catch {
        storage = null;
      }
      if (claimNewsletterPopup(storage)) setOpen(true);
    }, SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  // O script procura `[data-reach-form]` ao carregar, então entra DEPOIS de o
  // contêiner existir no DOM.
  useEffect(() => {
    if (!open || !formRef.current) return;
    const script = document.createElement("script");
    script.src = REACH_EMBED_SRC;
    script.async = true;
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => e.target === e.currentTarget && setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="newsletter-popup-title"
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Fechar"
          className="absolute right-3 top-3 rounded-full p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
        >
          <X className="h-5 w-5" />
        </button>
        <h2
          id="newsletter-popup-title"
          className="pr-8 text-xl font-bold text-navy-900"
        >
          Receba nossas novidades
        </h2>
        <p className="mb-4 mt-1 text-sm text-gray-600">
          Assine a newsletter da LeadForge Digital e receba dicas de marketing,
          automação e sites para o seu negócio.
        </p>
        <div ref={formRef} data-reach-form={REACH_FORM_ID} />
      </div>
    </div>
  );
}
