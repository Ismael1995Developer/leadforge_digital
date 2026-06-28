"use client";

import { MessageCircle } from "lucide-react";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";

export function WhatsAppFloat() {
  const [isVisible, setIsVisible] = useState(false);
  const pathname = usePathname();
  const phoneNumber = "5554991492210";
  const defaultMessage =
    "Olá! Gostaria de saber mais sobre seus serviços de desenvolvimento web.";

  useEffect(() => {
    // Mostrar o botão após 2 segundos
    const timer = setTimeout(() => {
      setIsVisible(true);
    }, 2000);

    return () => clearTimeout(timer);
  }, []);

  const whatsappUrl = `https://wa.me/${phoneNumber}?text=${encodeURIComponent(defaultMessage)}`;

  // Não mostrar na página /loja
  if (!isVisible || pathname?.startsWith("/loja")) return null;

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="fixed bottom-6 right-6 z-50 bg-green-500 hover:bg-green-600 text-white p-4 rounded-full shadow-lg hover:shadow-xl transition-all duration-300 animate-bounce hover:animate-none group"
      aria-label="Fale conosco no WhatsApp"
    >
      <MessageCircle className="h-6 w-6 group-hover:scale-110 transition-transform" />
      <span className="sr-only">WhatsApp</span>
    </a>
  );
}
