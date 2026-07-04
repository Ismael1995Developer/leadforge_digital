"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Archive,
  BellOff,
  MessageSquare,
  PenSquare,
  Pin,
  Search,
} from "lucide-react";
import { cn } from "@/utils/utils";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { formatStamp, isGroupJid, jidToNumber } from "@/lib/whatsapp/ui";
import type { WaChat } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";
import { ChatMenu } from "./ChatMenu";
import { CreateClientModal } from "./CreateClientModal";
import { RenameContactModal } from "./RenameContactModal";

/** Lista de conversas com busca + atalho para iniciar uma nova conversa. */
export function ChatList({ account }: { account: SpaceId }) {
  const {
    chatsOf,
    archivedChatsOf,
    activeJid,
    openChat,
    markRead,
    markChatUnread,
    setChatFlags,
    deleteChat,
    startNewChat,
  } = useWhatsApp();
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [renamingChat, setRenamingChat] = useState<WaChat | null>(null);
  const [creatingClientChat, setCreatingClientChat] = useState<WaChat | null>(
    null,
  );
  const canCreateClient = getSpace(account).showClients;

  const archived = archivedChatsOf(account);
  const chats = showArchived ? archived : chatsOf(account);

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

  const handleTogglePin = (chat: WaChat) => {
    void setChatFlags(account, chat.id, { pinned: !chat.pinned }).catch(
      () => undefined,
    );
  };

  const handleToggleMute = (chat: WaChat) => {
    void setChatFlags(account, chat.id, { muted: !chat.muted }).catch(
      () => undefined,
    );
  };

  const handleToggleRead = (chat: WaChat) => {
    if (chat.unread > 0) void markRead(account, chat.id);
    else void markChatUnread(account, chat.id).catch(() => undefined);
  };

  const handleToggleArchive = (chat: WaChat) => {
    void setChatFlags(account, chat.id, { archived: !chat.archived }).catch(
      () => undefined,
    );
  };

  const handleDelete = (chat: WaChat) => {
    if (
      !confirm(
        `Apagar a conversa com "${chat.name || jidToNumber(chat.id)}"? Isso só remove daqui — não apaga no WhatsApp.`,
      )
    )
      return;
    void deleteChat(account, chat.id).catch(() =>
      alert("Não foi possível apagar a conversa."),
    );
  };

  const rowActions = {
    canCreateClient,
    onTogglePin: handleTogglePin,
    onToggleMute: handleToggleMute,
    onToggleRead: handleToggleRead,
    onToggleArchive: handleToggleArchive,
    onRename: setRenamingChat,
    onCreateClient: setCreatingClientChat,
    onDelete: handleDelete,
  };

  // Separa grupos das conversas individuais — só mostra os cabeçalhos quando
  // há os dois tipos (evita ruído visual em espaços sem grupos).
  const isGroupChat = (c: WaChat) => c.isGroup || isGroupJid(c.id);
  const individualChats = filtered.filter((c) => !isGroupChat(c));
  const groupChats = filtered.filter(isGroupChat);
  const showHeaders = individualChats.length > 0 && groupChats.length > 0;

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

      {showArchived ? (
        <button
          type="button"
          onClick={() => setShowArchived(false)}
          className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5 text-left text-sm font-medium text-white transition-colors hover:bg-white/5"
        >
          <ArrowLeft className="h-4 w-4 text-navy-100/60" />
          Arquivadas
        </button>
      ) : (
        archived.length > 0 && (
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5 text-left text-sm text-navy-100/70 transition-colors hover:bg-white/5"
          >
            <Archive className="h-4 w-4 shrink-0 text-navy-100/40" />
            <span className="flex-1">Arquivadas</span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-navy-100/50">
              {archived.length}
            </span>
          </button>
        )
      )}

      {chats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          {showArchived ? (
            <>
              <Archive className="h-9 w-9 text-navy-100/15" />
              <p className="text-sm text-navy-100/40">
                Nenhuma conversa arquivada.
              </p>
            </>
          ) : (
            <>
              <MessageSquare className="h-9 w-9 text-navy-100/15" />
              <p className="text-sm text-navy-100/40">
                Nenhuma conversa ainda.
              </p>
              <p className="max-w-[15rem] text-xs text-navy-100/25">
                Toque em nova conversa para começar um atendimento.
              </p>
            </>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <p className="p-6 text-center text-xs text-navy-100/40">
          Nada encontrado para “{search}”.
        </p>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {individualChats.length > 0 && (
            <ChatSection
              account={account}
              title={showHeaders ? "Conversas" : undefined}
              chats={individualChats}
              activeJid={activeJid}
              onOpen={handleOpen}
              {...rowActions}
            />
          )}
          {groupChats.length > 0 && (
            <ChatSection
              account={account}
              title="Grupos"
              chats={groupChats}
              activeJid={activeJid}
              onOpen={handleOpen}
              {...rowActions}
            />
          )}
        </div>
      )}

      {renamingChat && (
        <RenameContactModal
          account={account}
          chat={renamingChat}
          onClose={() => setRenamingChat(null)}
        />
      )}

      {creatingClientChat && (
        <CreateClientModal
          account={account}
          chat={creatingClientChat}
          onClose={() => setCreatingClientChat(null)}
        />
      )}
    </div>
  );
}

interface RowActions {
  canCreateClient: boolean;
  onTogglePin: (chat: WaChat) => void;
  onToggleMute: (chat: WaChat) => void;
  onToggleRead: (chat: WaChat) => void;
  onToggleArchive: (chat: WaChat) => void;
  onRename: (chat: WaChat) => void;
  onCreateClient: (chat: WaChat) => void;
  onDelete: (chat: WaChat) => void;
}

function ChatSection({
  account,
  title,
  chats,
  activeJid,
  onOpen,
  ...rowActions
}: {
  account: SpaceId;
  title?: string;
  chats: WaChat[];
  activeJid: string | null;
  onOpen: (jid: string) => void;
} & RowActions) {
  return (
    <div>
      {title && (
        <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-navy-100/30">
          {title}
        </p>
      )}
      <ul className="divide-y divide-white/5">
        {chats.map((chat) => (
          <ChatRow
            key={chat.id}
            account={account}
            chat={chat}
            active={chat.id === activeJid}
            onOpen={onOpen}
            {...rowActions}
          />
        ))}
      </ul>
    </div>
  );
}

function ChatRow({
  account,
  chat,
  active,
  onOpen,
  canCreateClient,
  onTogglePin,
  onToggleMute,
  onToggleRead,
  onToggleArchive,
  onRename,
  onCreateClient,
  onDelete,
}: {
  account: SpaceId;
  chat: WaChat;
  active: boolean;
  onOpen: (jid: string) => void;
} & RowActions) {
  const isGroup = chat.isGroup || isGroupJid(chat.id);
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpen(chat.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onOpen(chat.id);
        }}
        className={cn(
          "group flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors",
          active ? "bg-white/10" : "hover:bg-white/5",
        )}
      >
        <ContactAvatar
          account={account}
          jid={chat.id}
          name={chat.name}
          isGroup={isGroup}
          size={40}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {chat.pinned && (
              <Pin className="h-3 w-3 shrink-0 text-navy-100/40" />
            )}
            <p className="truncate text-sm font-medium text-white">
              {chat.name || jidToNumber(chat.id)}
            </p>
            {chat.muted && (
              <BellOff className="h-3 w-3 shrink-0 text-navy-100/30" />
            )}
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
        <ChatMenu
          chat={chat}
          canCreateClient={canCreateClient}
          onTogglePin={() => onTogglePin(chat)}
          onToggleMute={() => onToggleMute(chat)}
          onToggleRead={() => onToggleRead(chat)}
          onToggleArchive={() => onToggleArchive(chat)}
          onRename={() => onRename(chat)}
          onCreateClient={() => onCreateClient(chat)}
          onDelete={() => onDelete(chat)}
        />
      </div>
    </li>
  );
}
