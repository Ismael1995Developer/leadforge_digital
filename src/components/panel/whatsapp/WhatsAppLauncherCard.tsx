"use client";

import Link from "next/link";
import { MessageCircle, Settings } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import { statusInfo } from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

/**
 * Card de acesso ao WhatsApp na página "Meu Dia" (presente nos 3 espaços).
 * Substitui o antigo botão flutuante: mostra o status por conta + não-lidas e
 * abre o painel de atendimento. Admin tem atalho para as Configurações.
 */
export function WhatsAppLauncherCard() {
  const {
    accountIds,
    statusOf,
    labelOf,
    unreadOf,
    totalUnread,
    setOpen,
    isAdmin,
  } = useWhatsApp();

  const connectedCount = accountIds.filter(
    (id) => statusOf(id) === "connected",
  ).length;
  const noneConnected = accountIds.length > 0 && connectedCount === 0;

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-3 flex items-center gap-2">
        <FaWhatsapp className="h-4 w-4 text-emerald-400" />
        <h2 className="text-sm font-semibold text-white">WhatsApp</h2>
        {totalUnread > 0 && (
          <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-emerald-500 px-1 text-[11px] font-bold text-white">
            {totalUnread > 99 ? "99+" : totalUnread}
          </span>
        )}
        {isAdmin && (
          <Link
            href="/dashboard/configuracoes"
            className="ml-auto inline-flex items-center gap-1 text-xs text-navy-100/40 transition-colors hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
            Configurar
          </Link>
        )}
      </div>

      <div className="mb-4 space-y-1.5">
        {accountIds.length === 0 ? (
          <p className="text-xs text-navy-100/40">Nenhuma conta disponível.</p>
        ) : (
          accountIds.map((id) => {
            const st = statusInfo(statusOf(id));
            const unread = unreadOf(id);
            return (
              <div key={id} className="flex items-center gap-2 text-xs">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)} />
                <span className="truncate text-navy-100/70">{labelOf(id)}</span>
                <span className={cn("text-[11px]", st.text)}>· {st.label}</span>
                {unread > 0 && (
                  <span className="ml-auto flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95"
      >
        <MessageCircle className="h-4 w-4" />
        Abrir atendimento
      </button>

      {noneConnected && (
        <p className="mt-2 text-center text-[11px] text-navy-100/30">
          {isAdmin
            ? "Nenhum número conectado — conecte em Configurações."
            : "Nenhum número conectado ainda."}
        </p>
      )}
    </div>
  );
}
