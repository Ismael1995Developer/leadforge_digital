"use client";

import { MessageSquare, Users } from "lucide-react";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import {
  formatStamp,
  initials,
  isGroupJid,
  jidToNumber,
} from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

/** Lista de conversas da conta, ordenada por atividade recente. */
export function ChatList({ account }: { account: SpaceId }) {
  const { chatsOf, activeJid, openChat, markRead } = useWhatsApp();
  const chats = chatsOf(account);

  if (chats.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <MessageSquare className="h-9 w-9 text-navy-100/15" />
        <p className="text-sm text-navy-100/40">Nenhuma conversa ainda.</p>
        <p className="max-w-[15rem] text-xs text-navy-100/25">
          As conversas aparecem aqui conforme chegam mensagens.
        </p>
      </div>
    );
  }

  const handleOpen = (jid: string) => {
    openChat(jid);
    void markRead(account, jid);
  };

  return (
    <ul className="h-full divide-y divide-white/5 overflow-y-auto">
      {chats.map((chat) => {
        const active = chat.id === activeJid;
        const group = chat.isGroup || isGroupJid(chat.id);
        return (
          <li key={chat.id}>
            <button
              type="button"
              onClick={() => handleOpen(chat.id)}
              className={cn(
                "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors",
                active ? "bg-white/10" : "hover:bg-white/5",
              )}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-800 text-xs font-semibold text-navy-100/70">
                {group ? <Users className="h-4 w-4" /> : initials(chat.name)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium text-white">
                    {chat.name || jidToNumber(chat.id)}
                  </p>
                  <span className="ml-auto shrink-0 text-[10px] text-navy-100/40">
                    {formatStamp(chat.timestamp)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <p
                    className={cn(
                      "truncate text-xs",
                      chat.unread > 0 ? "text-navy-100/80" : "text-navy-100/40",
                    )}
                  >
                    {chat.lastFromMe ? "Você: " : ""}
                    {chat.lastText || "—"}
                  </p>
                  {chat.unread > 0 && (
                    <span className="ml-auto flex h-4 min-w-[1rem] shrink-0 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                      {chat.unread > 99 ? "99+" : chat.unread}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
