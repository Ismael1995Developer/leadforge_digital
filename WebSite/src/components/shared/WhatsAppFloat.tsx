"use client";

import { useState, useEffect } from "react";
import { PLATAFORMA } from "@website/content/plataforma";
import { MetaContactLink } from "./MetaContactLink";

/**
 * Botão flutuante de WhatsApp das páginas públicas — canal de conversão
 * principal do público local. Número/posicionamento vêm de
 * content/plataforma.ts (fonte única). Aparece após 2s pra não competir
 * com o carregamento inicial.
 */
export function WhatsAppFloat({
  mensagem = "Olá! Vim pelo site da LeadForge e quero saber mais sobre os serviços.",
  source = "whatsapp_float",
}: {
  /** Mensagem inicial; a página de produto passa a dela. */
  mensagem?: string;
  /** Origem do evento de contato (rastreio). */
  source?: string;
} = {}) {
  const [isVisible, setIsVisible] = useState(false);
  const defaultMessage = mensagem;

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsVisible(true);
    }, 2000);

    return () => clearTimeout(timer);
  }, []);

  const whatsappUrl = `https://wa.me/${PLATAFORMA.whatsapp}?text=${encodeURIComponent(defaultMessage)}`;

  if (!isVisible) return null;

  return (
    <MetaContactLink
      source={source}
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="fixed bottom-6 right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-green-500 text-white shadow-lg transition-all duration-300 hover:scale-110 hover:bg-green-600 hover:shadow-xl"
      aria-label="Fale conosco no WhatsApp"
    >
      {/* Ícone oficial do WhatsApp (mais reconhecível que um balão genérico) */}
      <svg
        viewBox="0 0 32 32"
        className="h-7 w-7 fill-current"
        aria-hidden="true"
      >
        <path d="M16.004 3.2c-7.06 0-12.8 5.74-12.8 12.8 0 2.257.59 4.462 1.712 6.406L3.2 28.8l6.567-1.68a12.74 12.74 0 0 0 6.237 1.606h.005c7.059 0 12.799-5.74 12.799-12.8s-5.74-12.726-12.804-12.726zm0 23.366h-.004a10.6 10.6 0 0 1-5.406-1.48l-.388-.23-3.898.997 1.043-3.8-.253-.39a10.583 10.583 0 0 1-1.628-5.663c0-5.868 4.775-10.643 10.648-10.643 2.843 0 5.515 1.109 7.524 3.12a10.57 10.57 0 0 1 3.115 7.527c-.003 5.868-4.778 10.562-10.753 10.562zm5.837-7.953c-.32-.16-1.893-.934-2.187-1.04-.293-.107-.507-.16-.72.16-.213.32-.826 1.04-1.013 1.253-.187.214-.373.24-.693.08-.32-.16-1.351-.498-2.574-1.588-.951-.848-1.593-1.896-1.78-2.216-.187-.32-.02-.493.14-.652.144-.144.32-.374.48-.56.16-.187.213-.32.32-.534.107-.213.054-.4-.026-.56-.08-.16-.72-1.735-.987-2.375-.26-.624-.523-.54-.72-.55-.186-.008-.4-.01-.613-.01-.213 0-.56.08-.853.4-.294.32-1.12 1.094-1.12 2.669 0 1.574 1.146 3.095 1.306 3.309.16.213 2.256 3.443 5.466 4.829.764.33 1.36.527 1.825.674.767.244 1.465.21 2.017.127.615-.092 1.893-.774 2.16-1.521.267-.747.267-1.387.187-1.521-.08-.133-.293-.213-.613-.373z" />
      </svg>
      <span className="sr-only">WhatsApp</span>
    </MetaContactLink>
  );
}
