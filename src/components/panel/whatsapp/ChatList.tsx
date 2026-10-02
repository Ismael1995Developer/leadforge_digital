"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertCircle,
  ArrowLeft,
  Archive,
  BellOff,
  Loader2,
  MailWarning,
  MessageSquare,
  PenSquare,
  Pin,
  RefreshCcw,
  Search,
  Tag,
  UserRound,
} from "lucide-react";
import { cn } from "@/utils/utils";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { fetchDepartments, fetchFilteredChats } from "@/lib/whatsapp/client";
import { chatDisplayName, formatStamp, isGroupJid } from "@/lib/whatsapp/ui";
import {
  DEFAULT_FILTERS,
  hasActiveFilters,
  mergeServerChatsPage,
  overlayLiveChats,
  periodSince,
  type ChatFilterValues,
} from "@/lib/whatsapp/chatFilters";
import { departmentLabel } from "@/lib/whatsapp/ui";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { WaChat, WaInboxStatus } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";
import { ChatMenu } from "./ChatMenu";
import { CreateClientModal } from "./CreateClientModal";
import { RenameContactModal } from "./RenameContactModal";
import { ChatFiltersDesktop, ChatFiltersMobile } from "./ChatFilters";

/** Refetch de segurança da página 1 enquanto há filtro ativo — a lista viva
 *  (SSE/polling do provider) já atualiza campos das linhas visíveis via
 *  `overlayLiveChats`; isto cobre conversas que passaram a bater com o
 *  filtro e ainda não estão na página carregada. Intervalo entre o polling
 *  de chats vivos (5s) e o de reconciliação de contas (15s) do provider. */
const FILTERED_REFRESH_MS = 7000;

/** Lista de conversas com busca + filtros + atalho para iniciar uma nova conversa. */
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
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [filters, setFilters] = useState<ChatFilterValues>(DEFAULT_FILTERS);
  const [showArchived, setShowArchived] = useState(false);
  const [renamingChat, setRenamingChat] = useState<WaChat | null>(null);
  const [creatingClientChat, setCreatingClientChat] = useState<WaChat | null>(
    null,
  );
  const listScrollRef = useRef<HTMLDivElement>(null);
  const canCreateClient = getSpace(account).showClients;

  const liveChats = chatsOf(account);
  const archived = archivedChatsOf(account);
  const filtersActive = hasActiveFilters(filters);

  // Departamentos configurados em Configurações (fonte de verdade) — chats
  // vivos ainda entram na união abaixo pra cobrir slugs antigos/órfãos que
  // não têm mais um WaDepartment ativo por trás.
  const [configuredDepartments, setConfiguredDepartments] = useState<string[]>(
    [],
  );
  useEffect(() => {
    let active = true;
    fetchDepartments(account).then((list) => {
      if (active) setConfiguredDepartments(list.map((d) => d.slug));
    });
    return () => {
      active = false;
    };
  }, [account]);

  // Um departamento novo sem conversa nenhuma ainda aparece como opção de
  // filtro — não depende mais só do que já apareceu na lista viva.
  const departments = Array.from(
    new Set([
      ...configuredDepartments,
      ...(liveChats
        .map((c) => c.inbox?.department)
        .filter(Boolean) as string[]),
    ]),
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

  const patchFilters = (patch: Partial<ChatFilterValues>) =>
    setFilters((prev) => ({ ...prev, ...patch }));
  const clearFilters = () => setFilters(DEFAULT_FILTERS);

  // Modo filtrado: busca server-side, paginada, com debounce — só ativa
  // quando algum filtro está setado (preserva a lista viva/SSE sem chamada
  // extra no caso comum, sem filtro nenhum). Arquivadas continuam 100%
  // client-side (não fazem parte deste filtro).
  const [serverChats, setServerChats] = useState<WaChat[] | null>(null);
  const [serverCursor, setServerCursor] = useState<number | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Descarta respostas de fetch fora de ordem (debounce + retry manual). */
  const requestIdRef = useRef(0);

  const filterParams = useCallback(
    (before?: number) => ({
      status:
        filters.status !== "todos"
          ? (filters.status as WaInboxStatus)
          : undefined,
      department:
        filters.department !== "todos" ? filters.department : undefined,
      assigneeId: filters.assignee !== "todos" ? filters.assignee : undefined,
      tag: filters.tag !== "todos" ? filters.tag : undefined,
      unreadOnly: filters.unreadOnly,
      groupsOnly: filters.groupsOnly,
      since: periodSince(filters.period),
      q: filters.search.trim() || undefined,
      before,
      limit: 30,
    }),
    [filters],
  );

  const loadFilteredChats = useCallback(() => {
    const requestId = ++requestIdRef.current;
    setServerLoading(true);
    setServerError(false);
    fetchFilteredChats(account, filterParams())
      .then((page) => {
        if (requestIdRef.current !== requestId) return;
        setServerChats(page.chats);
        setServerCursor(page.nextCursor);
      })
      .catch(() => {
        if (requestIdRef.current !== requestId) return;
        setServerError(true);
      })
      .finally(() => {
        if (requestIdRef.current === requestId) setServerLoading(false);
      });
  }, [account, filterParams]);

  useEffect(() => {
    if (!filtersActive || showArchived) {
      setServerChats(null);
      setServerCursor(null);
      setServerError(false);
      return;
    }
    const timer = setTimeout(loadFilteredChats, 250);
    return () => clearTimeout(timer);
  }, [filtersActive, showArchived, loadFilteredChats]);

  // Refetch periódico da página 1 enquanto há filtro ativo — pega conversas
  // que passaram a bater com o filtro sem perder o que já foi carregado via
  // "Carregar mais" (ver mergeServerChatsPage). Falha aqui fica silenciosa:
  // o fetch principal acima já mostra erro com retry quando algo está errado.
  useEffect(() => {
    if (!filtersActive || showArchived) return;
    const interval = setInterval(() => {
      fetchFilteredChats(account, filterParams())
        .then((page) => {
          setServerChats((prev) =>
            prev ? mergeServerChatsPage(prev, page.chats) : page.chats,
          );
        })
        .catch(() => undefined);
    }, FILTERED_REFRESH_MS);
    return () => clearInterval(interval);
  }, [filtersActive, showArchived, account, filterParams]);

  const loadMore = async () => {
    if (serverCursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchFilteredChats(
        account,
        filterParams(serverCursor),
      );
      setServerChats((prev) => [...(prev ?? []), ...page.chats]);
      setServerCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const chats = showArchived
    ? archived
    : filtersActive
      ? overlayLiveChats(serverChats ?? [], liveChats, filters.unreadOnly)
      : liveChats;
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
        `Apagar a conversa com "${chatDisplayName(chat.id, chat.name)}"? Isso só remove daqui — não apaga no WhatsApp.`,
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

  const filterFieldOptions = { departments, agents, tags };
  const showInitialError =
    filtersActive && !showArchived && serverError && serverChats === null;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/10 p-3">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-white/5 bg-navy-900 px-3.5 py-2">
          <Search className="h-4 w-4 shrink-0 text-navy-100/30" />
          <input
            value={filters.search}
            onChange={(e) => patchFilters({ search: e.target.value })}
            placeholder="Buscar conversa, contato ou tag"
            className="w-full bg-transparent text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>
        {!isDesktop && (
          <ChatFiltersMobile
            values={filters}
            onApply={setFilters}
            onClear={clearFilters}
            {...filterFieldOptions}
          />
        )}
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

      <QuickFilters
        value={
          filters.groupsOnly
            ? "grupos"
            : filters.unreadOnly
              ? "nao_lidas"
              : "todas"
        }
        unreadChats={liveChats.filter((c) => c.unread > 0).length}
        onChange={(v) =>
          patchFilters({
            unreadOnly: v === "nao_lidas",
            groupsOnly: v === "grupos",
          })
        }
      />

      {isDesktop && (
        <ChatFiltersDesktop
          values={filters}
          onChange={patchFilters}
          onClear={clearFilters}
          {...filterFieldOptions}
        />
      )}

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

      {showInitialError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <AlertCircle className="h-9 w-9 text-red-400/60" />
          <p className="text-sm text-navy-100/40">
            Não foi possível carregar as conversas.
          </p>
          <button
            type="button"
            onClick={loadFilteredChats}
            className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <RefreshCcw className="h-3.5 w-3.5" />
            Tentar novamente
          </button>
        </div>
      ) : filtersActive &&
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
          ) : filtersActive ? (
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
              hasMore={filtersActive && !showArchived && serverCursor !== null}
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
            filtersActive &&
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
          "group flex w-full cursor-pointer items-center gap-3 border-l-2 px-3 py-2.5 text-left transition-colors",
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
          size={40}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {chat.pinned && (
              <Pin className="h-3 w-3 shrink-0 text-navy-100/40" />
            )}
            <p
              className={cn(
                "truncate text-sm text-white",
                chat.unread > 0 ? "font-semibold" : "font-medium",
              )}
            >
              {chatDisplayName(chat.id, chat.name)}
            </p>
            {chat.muted && (
              <BellOff className="h-3 w-3 shrink-0 text-navy-100/30" />
            )}
            <span
              className={cn(
                "ml-auto shrink-0 text-[10px]",
                chat.unread > 0
                  ? "font-medium text-emerald-300"
                  : "text-navy-100/40",
              )}
            >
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
              <span className="ml-auto flex h-5 min-w-[1.25rem] shrink-0 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-navy-950">
                {chat.unread > 99 ? "99+" : chat.unread}
              </span>
            )}
          </div>
          {chat.inbox && (
            // Uma linha só (sem quebrar): com status, fila, responsável e
            // tags a linha da conversa chegava a três alturas diferentes.
            <div className="mt-1 flex items-center gap-1 overflow-hidden">
              <span
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  statusClass(chat.inbox.status),
                )}
              >
                {statusLabel(chat.inbox.status)}
              </span>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/55">
                {departmentLabel(chat.inbox.department)}
              </span>
              {chat.inbox.assigneeName && (
                <span className="inline-flex min-w-0 max-w-[8rem] items-center gap-1 rounded-full bg-sky-400/10 px-1.5 py-0.5 text-[10px] text-sky-100/80">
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

type QuickFilter = "todas" | "nao_lidas" | "grupos";

const QUICK_FILTERS: Array<{ value: QuickFilter; label: string }> = [
  { value: "todas", label: "Todas" },
  { value: "nao_lidas", label: "Não lidas" },
  { value: "grupos", label: "Grupos" },
];

/** Atalhos sempre à vista (como no WhatsApp) — antes "não lidas" só existia
 *  dentro do painel de filtros e grupo não tinha filtro nenhum. */
function QuickFilters({
  value,
  unreadChats,
  onChange,
}: {
  value: QuickFilter;
  unreadChats: number;
  onChange: (value: QuickFilter) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Mostrar conversas"
      className="flex gap-1.5 border-b border-white/10 px-3 py-2"
    >
      {QUICK_FILTERS.map((f) => {
        const active = value === f.value;
        return (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(f.value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
              active
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-white/5 text-navy-100/60 hover:bg-white/10 hover:text-white",
            )}
          >
            {f.label}
            {f.value === "nao_lidas" && unreadChats > 0 && (
              <span className="rounded-full bg-emerald-500 px-1.5 text-[10px] font-semibold leading-4 text-navy-950">
                {unreadChats > 99 ? "99+" : unreadChats}
              </span>
            )}
          </button>
        );
      })}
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
