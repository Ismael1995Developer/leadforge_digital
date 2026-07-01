"use client";

import { useState } from "react";
import { MessageSquare, PenSquare, Search, Users } from "lucide-react";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import {
  formatStamp,
  initials,
  isGroupJid,
  jidToNumber,
} from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

/** Lista de conversas com busca + atalho para iniciar uma nova conversa. */
export function ChatList({ account }: { account: SpaceId }) {
  const { chatsOf, activeJid, openChat, markRead, startNewChat } =
    useWhatsApp();
  const chats = chatsOf(account);
  const [search, setSearch] = useState("");

  const q = search.trim().toLowerCase();
  const filtered = chats.filter((c) => {
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      jidToNumber(c.id).includes(q) ||
      c.lastText.toLowerCase().includes(q)
    );
  });

  const handleOpen = (jid: string) => {
    openChat(jid);
    void markRead(account, jid);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/10 p-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg bg-navy-900 px-2.5 py-1.5">
          <Search className="h-4 w-4 shrink-0 text-navy-100/30" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar conversa"
            className="w-full bg-transparent text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={startNewChat}
          title="Nova conversa"
          aria-label="Nova conversa"
          className="shrink-0 rounded-lg bg-emerald-600 p-2 text-white transition-colors hover:bg-emerald-500"
        >
          <PenSquare className="h-4 w-4" />
        </button>
      </div>

      {chats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <MessageSquare className="h-9 w-9 text-navy-100/15" />
          <p className="text-sm text-navy-100/40">Nenhuma conversa ainda.</p>
          <p className="max-w-[15rem] text-xs text-navy-100/25">
            Toque em nova conversa para começar um atendimento.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <p className="p-6 text-center text-xs text-navy-100/40">
          Nada encontrado para “{search}”.
        </p>
      ) : (
        <ul className="flex-1 divide-y divide-white/5 overflow-y-auto">
          {filtered.map((chat) => {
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
                    {group ? (
                      <Users className="h-4 w-4" />
                    ) : (
                      initials(chat.name)
                    )}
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
                          chat.unread > 0
                            ? "text-navy-100/80"
                            : "text-navy-100/40",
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
      )}
    </div>
  );
}
