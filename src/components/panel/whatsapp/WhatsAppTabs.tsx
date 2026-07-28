"use client";

import { cn } from "@/utils/utils";
import { statusInfo } from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

/** Abas horizontais — uma por conta (espaço) — com dot de status e não-lidas. */
export function WhatsAppTabs() {
  const {
    accountIds,
    activeAccountId,
    selectAccount,
    labelOf,
    statusOf,
    unreadOf,
  } = useWhatsApp();

  if (accountIds.length === 0) return null;

  return (
    <div className="flex gap-1 overflow-x-auto border-b border-white/10 bg-whatsapp-header p-1.5">
      {accountIds.map((id) => {
        const active = id === activeAccountId;
        const st = statusInfo(statusOf(id));
        const unread = unreadOf(id);
        return (
          <button
            key={id}
            type="button"
            onClick={() => selectAccount(id)}
            title={st.label}
            className={cn(
              "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              active
                ? "bg-white/10 text-white"
                : "text-navy-100/60 hover:bg-white/5 hover:text-white",
            )}
          >
            <span
              className={cn("h-2 w-2 rounded-full", st.dot)}
              aria-hidden="true"
            />
            {labelOf(id)}
            {unread > 0 && (
              <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
