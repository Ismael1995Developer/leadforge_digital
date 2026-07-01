"use client";

import { FaWhatsapp } from "react-icons/fa";
import { useWhatsApp } from "./WhatsAppProvider";
import { WhatsAppPanel } from "./WhatsAppPanel";

/**
 * Botão flutuante (canto inferior direito) que abre o widget de WhatsApp.
 * Fica acima do ActiveTimersDock (reposicionado para `bottom-24`) para não
 * colidirem. Mostra o total de mensagens não-lidas de todas as contas.
 */
export function WhatsAppDock() {
  const { open, setOpen, totalUnread } = useWhatsApp();

  if (open) return <WhatsAppPanel />;

  const handleOpen = () => {
    setOpen(true);
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
  };

  return (
    <button
      type="button"
      onClick={handleOpen}
      aria-label="Abrir WhatsApp"
      className="print-hide fixed bottom-4 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-2xl shadow-emerald-900/40 ring-1 ring-white/10 transition-transform hover:scale-105 active:scale-95"
    >
      <FaWhatsapp className="h-7 w-7" />
      {totalUnread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white ring-2 ring-navy-950">
          {totalUnread > 99 ? "99+" : totalUnread}
        </span>
      )}
    </button>
  );
}
