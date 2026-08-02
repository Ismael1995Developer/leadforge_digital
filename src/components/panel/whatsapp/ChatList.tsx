"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowLeft,
  Archive,
  BellOff,
  Loader2,
  MailWarning,
  MessageSquare,
  PenSquare,
  Pin,
  Search,
  Tag,
  UserRound,
} from "lucide-react";
import { cn } from "@/utils/utils";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { fetchFilteredChats } from "@/lib/whatsapp/client";
import { formatStamp, isGroupJid, jidToNumber } from "@/lib/whatsapp/ui";
import type { WaChat, WaInboxStatus } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";
import { ChatMenu } from "./ChatMenu";
import { CreateClientModal } from "./CreateClientModal";
import { RenameContactModal } from "./RenameContactModal";

type PeriodPreset = "todos" | "hoje" | "7d" | "30d";

function periodSince(preset: PeriodPreset): number | undefined {
  if (preset === "todos") return undefined;
  const days = preset === "hoje" ? 1 : preset === "7d" ? 7 : 30;
  return Math.floor(Date.now() / 1000) - days * 24 * 60 * 60;
}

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
  const [periodFilter, setPeriodFilter] = useState<PeriodPreset>("todos");
  const [showArchived, setShowArchived] = useState(false);
  const [renamingChat, setRenamingChat] = useState<WaChat | null>(null);
  const [creatingClientChat, setCreatingClientChat] = useState<WaChat | null>(
    null,
  );
  const listScrollRef = useRef<HTMLDivElement>(null);
  const canCreateClient = getSpace(account).showClients;

  const liveChats = chatsOf(account);
  const archived = archivedChatsOf(account);

  const q = search.trim();
  const hasActiveFilters =
    statusFilter !== "todos" ||
    departmentFilter !== "todos" ||
    assigneeFilter !== "todos" ||
    tagFilter !== "todos" ||
    unreadOnly ||
    periodFilter !== "todos" ||
    q !== "";

  // Opções dos filtros derivadas da lista viva (mesmo padrão já usado pra
  // "departments" antes desta mudança) — não depende de endpoint novo.
  const departments = Array.from(
    new Set(
      liveChats.map((c) => c.inbox?.department).filter(Boolean) as string[],
    ),
  ).sort();
  const agents = Array.from(
    new Map(
      liveChats
        .filter((c) => c.inbox?.assigneeId)
        .map((c) => [c.inbox!.assigneeId!, c.inbox!.assigneeName ?? ""]),
    ),
  );
  const tags = Array.from(
    new Set(liveChats.flatMap((c) => c.inbox?.tagNames ?? [])),
  ).sort();

  // Modo filtrado: busca server-side, paginada, com debounce — só ativa
  // quando algum filtro está setado (preserva a lista viva/SSE sem chamada
  // extra no caso comum, sem filtro nenhum). Arquivadas continuam 100%
  // client-side (não fazem parte deste filtro).
  const [serverChats, setServerChats] = useState<WaChat[] | null>(null);
  const [serverCursor, setServerCursor] = useState<number | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (!hasActiveFilters || showArchived) {
      setServerChats(null);
      setServerCursor(null);
      return;
    }
    let cancelled = false;
    setServerLoading(true);
    const timer = setTimeout(() => {
      fetchFilteredChats(account, {
        status:
          statusFilter !== "todos"
            ? (statusFilter as WaInboxStatus)
            : undefined,
        department: departmentFilter !== "todos" ? departmentFilter : undefined,
        assigneeId: assigneeFilter !== "todos" ? assigneeFilter : undefined,
        tag: tagFilter !== "todos" ? tagFilter : undefined,
        unreadOnly,
        since: periodSince(periodFilter),
        q: q || undefined,
        limit: 30,
      })
        .then((page) => {
          if (cancelled) return;
          setServerChats(page.chats);
          setServerCursor(page.nextCursor);
        })
        .catch(() => {
          if (!cancelled) {
            setServerChats([]);
            setServerCursor(null);
          }
        })
        .finally(() => {
          if (!cancelled) setServerLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    account,
    hasActiveFilters,
    showArchived,
    statusFilter,
    departmentFilter,
    assigneeFilter,
    tagFilter,
    unreadOnly,
    periodFilter,
    q,
  ]);

  const loadMore = async () => {
    if (serverCursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchFilteredChats(account, {
        status:
          statusFilter !== "todos"
            ? (statusFilter as WaInboxStatus)
            : undefined,
        department: departmentFilter !== "todos" ? departmentFilter : undefined,
        assigneeId: assigneeFilter !== "todos" ? assigneeFilter : undefined,
        tag: tagFilter !== "todos" ? tagFilter : undefined,
        unreadOnly,
        since: periodSince(periodFilter),
        q: q || undefined,
        before: serverCursor,
        limit: 30,
      });
      setServerChats((prev) => [...(prev ?? []), ...page.chats]);
      setServerCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const chats = showArchived
    ? archived
    : hasActiveFilters
      ? (serverChats ?? [])
      : liveChats;
  // Filtro já aplicado no servidor no modo filtrado; sem filtro nenhum ou
  // arquivadas, `chats` já é exatamente o que deve ser exibido.
  const filtered = chats;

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
          <option value="todos">Todos os responsáveis</option>
          {agents.map(([id, name]) => (
            <option key={id} value={id}>
              {name || "Sem nome"}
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
              {tag}
            </option>
          ))}
        </select>
        <select
          value={periodFilter}
          onChange={(e) => setPeriodFilter(e.target.value as PeriodPreset)}
          className="rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20"
        >
          <option value="todos">Qualquer período</option>
          <option value="hoje">Hoje</option>
          <option value="7d">Últimos 7 dias</option>
          <option value="30d">Últimos 30 dias</option>
        </select>
        <label className="flex items-center gap-1.5 rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-white/20 bg-navy-950 accent-emerald-500"
          />
          Só não lidas
        </label>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setStatusFilter("todos");
              setDepartmentFilter("todos");
              setAssigneeFilter("todos");
              setTagFilter("todos");
              setUnreadOnly(false);
              setPeriodFilter("todos");
            }}
            className="rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
          >
            Limpar filtros
          </button>
        )}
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

      {hasActiveFilters &&
      !showArchived &&
      serverLoading &&
      serverChats === null ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : chats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          {showArchived ? (
            <>
              <Archive className="h-9 w-9 text-navy-100/15" />
              <p className="text-sm text-navy-100/40">
                Nenhuma conversa arquivada.
              </p>
            </>
          ) : hasActiveFilters ? (
            <>
              <MailWarning className="h-9 w-9 text-navy-100/15" />
              <p className="text-sm text-navy-100/40">
                Nada encontrado para estes filtros.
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
      ) : (
        <div ref={listScrollRef} className="flex-1 overflow-y-auto">
          {filtered.length > 40 && (
            <VirtualChatCollection
              scrollRef={listScrollRef}
              account={account}
              individualChats={individualChats}
              groupChats={groupChats}
              showHeaders={showHeaders}
              activeJid={activeJid}
              onOpen={handleOpen}
              hasMore={
                hasActiveFilters && !showArchived && serverCursor !== null
              }
              loadingMore={loadingMore}
              onLoadMore={() => void loadMore()}
              {...rowActions}
            />
          )}
          {filtered.length <= 40 && individualChats.length > 0 && (
            <ChatSection
              account={account}
              title={showHeaders ? "Conversas" : undefined}
              chats={individualChats}
              activeJid={activeJid}
              onOpen={handleOpen}
              {...rowActions}
            />
          )}
          {filtered.length <= 40 && groupChats.length > 0 && (
            <ChatSection
              account={account}
              title="Grupos"
              chats={groupChats}
              activeJid={activeJid}
              onOpen={handleOpen}
              {...rowActions}
            />
          )}
          {filtered.length <= 40 &&
            hasActiveFilters &&
            !showArchived &&
            serverCursor !== null && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="rounded-full border border-white/10 px-4 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
                >
                  {loadingMore ? "Carregando…" : "Carregar mais"}
                </button>
              </div>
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

type VirtualChatItem =
  | { type: "header"; id: string; label: string }
  | { type: "chat"; id: string; chat: WaChat }
  | { type: "load-more"; id: string };

function VirtualChatCollection({
  scrollRef,
  account,
  individualChats,
  groupChats,
  showHeaders,
  activeJid,
  onOpen,
  hasMore,
  loadingMore,
  onLoadMore,
  ...rowActions
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  account: SpaceId;
  individualChats: WaChat[];
  groupChats: WaChat[];
  showHeaders: boolean;
  activeJid: string | null;
  onOpen: (jid: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
} & RowActions) {
  const items = useMemo<VirtualChatItem[]>(() => {
    const result: VirtualChatItem[] = [];
    if (individualChats.length > 0) {
      if (showHeaders) {
        result.push({
          type: "header",
          id: "header-conversas",
          label: "Conversas",
        });
      }
      individualChats.forEach((chat) =>
        result.push({ type: "chat", id: `chat-${chat.id}`, chat }),
      );
    }
    if (groupChats.length > 0) {
      result.push({ type: "header", id: "header-grupos", label: "Grupos" });
      groupChats.forEach((chat) =>
        result.push({ type: "chat", id: `chat-${chat.id}`, chat }),
      );
    }
    if (hasMore) result.push({ type: "load-more", id: "load-more" });
    return result;
  }, [groupChats, hasMore, individualChats, showHeaders]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      const item = items[index];
      return item?.type === "header"
        ? 32
        : item?.type === "load-more"
          ? 56
          : 92;
    },
    getItemKey: (index) => items[index]?.id ?? index,
    overscan: 8,
  });

  return (
    <div
      role="list"
      className="relative w-full"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((virtualRow) => {
        const item = items[virtualRow.index];
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            className="absolute left-0 top-0 w-full"
            style={{ transform: `translateY(${virtualRow.start}px)` }}
          >
            {item.type === "header" ? (
              <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-navy-100/30">
                {item.label}
              </p>
            ) : item.type === "load-more" ? (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="rounded-full border border-white/10 px-4 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
                >
                  {loadingMore ? "Carregando…" : "Carregar mais"}
                </button>
              </div>
            ) : (
              <ChatRow
                account={account}
                chat={item.chat}
                active={item.chat.id === activeJid}
                onOpen={onOpen}
                {...rowActions}
              />
            )}
          </div>
        );
      })}
    </div>
  );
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
      <div role="list" className="divide-y divide-white/5">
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
      </div>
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
    <div role="listitem">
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
    </div>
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
