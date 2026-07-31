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
  Tag,
  UserRound,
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
  const [statusFilter, setStatusFilter] = useState("todos");
  const [departmentFilter, setDepartmentFilter] = useState("todos");
  const [assigneeFilter, setAssigneeFilter] = useState("todos");
  const [tagFilter, setTagFilter] = useState("todos");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [renamingChat, setRenamingChat] = useState<WaChat | null>(null);
  const [creatingClientChat, setCreatingClientChat] = useState<WaChat | null>(
    null,
  );
  const canCreateClient = getSpace(account).showClients;

  const archived = archivedChatsOf(account);
  const chats = showArchived ? archived : chatsOf(account);

  const q = search.trim().toLowerCase();
  const departments = Array.from(
    new Set(chats.map((c) => c.inbox?.department).filter(Boolean) as string[]),
  ).sort();
  const assignees = Array.from(
    new Set(
      chats
        .map((c) => c.inbox?.assigneeName)
        .filter((value): value is string => Boolean(value)),
    ),
  ).sort();
  const tags = Array.from(
    new Set(chats.flatMap((c) => c.inbox?.tagNames ?? [])),
  ).sort();
  const filtered = chats.filter((c) => {
    if (statusFilter !== "todos" && c.inbox?.status !== statusFilter) {
      return false;
    }
    if (
      assigneeFilter !== "todos" &&
      c.inbox?.assigneeName !== assigneeFilter
    ) {
      return false;
    }
    if (tagFilter !== "todos" && !c.inbox?.tagNames.includes(tagFilter)) {
      return false;
    }
    if (unreadOnly && c.unread <= 0) return false;
    if (
      departmentFilter !== "todos" &&
      c.inbox?.department !== departmentFilter
    ) {
      return false;
    }
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      jidToNumber(c.id).includes(q) ||
      c.lastText.toLowerCase().includes(q) ||
      (c.inbox?.assigneeName ?? "").toLowerCase().includes(q) ||
      (c.inbox?.tagNames ?? []).some((tag) => tag.toLowerCase().includes(q))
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
      <div className="flex items-center gap-2 border-b border-white/10 p-3">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-white/5 bg-navy-900 px-3.5 py-2">
          <Search className="h-4 w-4 shrink-0 text-navy-100/30" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar conversa, contato ou tag"
            className="w-full bg-transparent text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={startNewChat}
          title="Nova conversa"
          aria-label="Nova conversa"
          className="shrink-0 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 p-2.5 text-white shadow-lg shadow-emerald-950/30 transition-transform hover:scale-105 active:scale-95"
        >
          <PenSquare className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 border-b border-white/10 px-3 pb-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20"
        >
          <option value="todos">Todos os status</option>
          <option value="novo">Novo</option>
          <option value="aguardando">Aguardando</option>
          <option value="em_atendimento">Em atendimento</option>
          <option value="pendente">Pendente</option>
          <option value="encerrado">Encerrado</option>
        </select>
        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          className="rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20"
        >
          <option value="todos">Todas as filas</option>
          {departments.map((department) => (
            <option key={department} value={department}>
              {departmentLabel(department)}
            </option>
          ))}
        </select>
        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          className="rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20"
        >
          <option value="todos">Todos os atendentes</option>
          {assignees.map((assignee) => (
            <option key={assignee} value={assignee}>
              {assignee}
            </option>
          ))}
        </select>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20"
        >
          <option value="todos">Todas as tags</option>
          {tags.map((tag) => (
            <option key={tag} value={tag}>
              #{tag}
            </option>
          ))}
        </select>
        <label className="col-span-2 flex cursor-pointer items-center gap-2 px-2 text-xs text-navy-100/65">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(event) => setUnreadOnly(event.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-900"
          />
          Somente não lidas
        </label>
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
          "group flex w-full cursor-pointer items-center gap-3 border-l-2 px-3 py-3 text-left transition-colors",
          active
            ? "border-emerald-400 bg-white/10"
            : "border-transparent hover:bg-white/5",
        )}
      >
        <ContactAvatar
          account={account}
          jid={chat.id}
          name={chat.name}
          isGroup={isGroup}
          size={44}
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
          {chat.inbox && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  statusClass(chat.inbox.status),
                )}
              >
                {statusLabel(chat.inbox.status)}
              </span>
              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/55">
                {departmentLabel(chat.inbox.department)}
              </span>
              {chat.inbox.assigneeName && (
                <span className="inline-flex max-w-[8rem] items-center gap-1 rounded-full bg-sky-400/10 px-1.5 py-0.5 text-[10px] text-sky-100/80">
                  <UserRound className="h-3 w-3 shrink-0" />
                  <span className="truncate">{chat.inbox.assigneeName}</span>
                </span>
              )}
              {chat.inbox.tagNames.slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex max-w-[7rem] items-center gap-1 rounded-full bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-100/80"
                >
                  <Tag className="h-3 w-3 shrink-0" />
                  <span className="truncate">{tag}</span>
                </span>
              ))}
            </div>
          )}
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

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    novo: "Novo",
    aguardando: "Aguardando",
    em_atendimento: "Em atendimento",
    pendente: "Pendente",
    encerrado: "Encerrado",
  };
  return labels[status] ?? status;
}

function statusClass(status: string): string {
  const classes: Record<string, string> = {
    novo: "bg-emerald-400/15 text-emerald-100",
    aguardando: "bg-sky-400/15 text-sky-100",
    em_atendimento: "bg-violet-400/15 text-violet-100",
    pendente: "bg-amber-400/15 text-amber-100",
    encerrado: "bg-zinc-400/15 text-zinc-100",
  };
  return classes[status] ?? "bg-white/10 text-navy-100/60";
}

function departmentLabel(value: string): string {
  const labels: Record<string, string> = {
    comercial: "Comercial",
    suporte: "Suporte",
    financeiro: "Financeiro",
  };
  return labels[value] ?? value.replace(/_/g, " ");
}
