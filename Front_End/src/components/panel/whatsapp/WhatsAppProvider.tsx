"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SpaceId } from "@backend/lib/spaces/config";
import * as api from "@backend/lib/whatsapp/client";
import {
  applyMessagePreview,
  shouldCountUnread,
} from "@backend/lib/whatsapp/chatPreview";
import {
  isTransitionalStatus,
  normalizeStatus,
} from "@backend/lib/whatsapp/ui";
import type {
  SessionError,
  SessionStatus,
  WaAccount,
  WaChat,
  WaInboxConversation,
  WaMessage,
  WaPresenceValue,
} from "@backend/lib/whatsapp/types";

// Se não chegar nenhuma atualização de presença em 10s, considera parado de
// digitar — protege contra o outro lado fechar o app sem mandar o "paused".
const PRESENCE_STALE_MS = 10_000;

interface SessionInfo {
  status: SessionStatus;
  phone?: string;
  qr?: string;
  /** Motivo real da parada, quando `status === "error"`. */
  error?: SessionError;
  displayName?: string;
  notify?: boolean;
}

/**
 * Normaliza o que chega do gateway (SSE, polling ou /accounts). Existe por dois
 * motivos: aceitar `"qr"` e `"qr_ready"` durante a janela em que site e gateway
 * estão em versões diferentes, e garantir que `error` só sobrevive enquanto o
 * status for `error` — senão a mensagem de erro ficava colada no card depois de
 * a conta já ter reconectado.
 */
function normalizeSession(state: Partial<SessionInfo>): SessionInfo {
  const status = normalizeStatus(state.status);
  return {
    ...state,
    status,
    error: status === "error" ? state.error : undefined,
  };
}

type MessageSub = (message: WaMessage) => void;

interface WhatsAppContextValue {
  /** Usuário está com a aba /dashboard/atendimento montada — usado para
   *  suprimir notificações do sistema quando a conversa já está visível. */
  viewing: boolean;
  setViewing: (value: boolean) => void;
  /** Se o usuário logado é admin (pode conectar/desconectar números). */
  isAdmin: boolean;
  /** Id do usuário logado — usado pra decidir se ele é autor de uma nota interna (editar/apagar). */
  currentUserId: string;
  /** Contas (espaços) que o usuário pode ver. */
  accountIds: SpaceId[];
  /** `true` quando a última tentativa de buscar as contas falhou (rede/servidor). */
  accountsError: boolean;
  /** Repete a busca de contas depois de uma falha. */
  retryAccounts: () => void;
  labelOf: (id: SpaceId) => string;
  statusOf: (id: SpaceId) => SessionStatus;
  phoneOf: (id: SpaceId) => string | undefined;
  qrOf: (id: SpaceId) => string | undefined;
  /** Motivo real da parada quando `statusOf(id) === "error"`. */
  errorOf: (id: SpaceId) => SessionError | undefined;
  /** Estado do canal de tempo real (SSE) desta conta — distinto do status de
   *  pareamento do WhatsApp (`statusOf`). */
  sseStatusOf: (id: SpaceId) => "connecting" | "open" | "closed";
  /** Rebusca as conversas da conta agora (usado pelo banner de reconexão). */
  refreshChats: (id: SpaceId) => Promise<void>;
  /** Conversas visíveis (sem as arquivadas), fixadas primeiro. */
  chatsOf: (id: SpaceId) => WaChat[];
  /** Só as conversas arquivadas. */
  archivedChatsOf: (id: SpaceId) => WaChat[];
  unreadOf: (id: SpaceId) => number;
  totalUnread: number;
  /** Presença ao vivo (digitando/gravando/online) de uma conversa específica. */
  presenceOf: (id: SpaceId, jid: string) => WaPresenceValue | undefined;
  /** Conta ativa — SEMPRE o Space ATIVO global do sistema (nunca escolhida
   *  pelo usuário dentro do Atendimento; ver `activeSpace` no Provider). Null
   *  quando o usuário não tem permissão de WhatsApp (`whatsappSpaces`) para o
   *  Space ativo — nesse caso não há conta nenhuma pra mostrar aqui. */
  activeAccountId: SpaceId | null;
  activeJid: string | null;
  openChat: (jid: string | null) => void;
  /** Modo "nova conversa" (formulário de número/contatos). */
  newChat: boolean;
  startNewChat: () => void;
  /** Ações. */
  connect: (id: SpaceId) => Promise<void>;
  /** Apaga as credenciais desta conta (e só dela) e pede um QR novo. */
  reset: (id: SpaceId) => Promise<void>;
  logout: (id: SpaceId) => Promise<void>;
  markRead: (id: SpaceId, jid: string) => Promise<void>;
  send: (
    id: SpaceId,
    jid: string,
    text: string,
    quotedId?: string,
  ) => Promise<WaMessage>;
  forwardMessage: (
    id: SpaceId,
    mid: string,
    toJid: string,
  ) => Promise<WaMessage>;
  deleteMessage: (
    id: SpaceId,
    jid: string,
    mid: string,
    mode: "me" | "everyone",
  ) => Promise<WaMessage>;
  react: (
    id: SpaceId,
    jid: string,
    mid: string,
    emoji: string,
  ) => Promise<WaMessage>;
  markChatUnread: (id: SpaceId, jid: string) => Promise<WaChat>;
  /** Silencia/fixa/arquiva uma conversa (patch parcial). */
  setChatFlags: (
    id: SpaceId,
    jid: string,
    patch: { muted?: boolean; pinned?: boolean; archived?: boolean },
  ) => Promise<WaChat>;
  /** Apaga a conversa do cache local — não apaga do WhatsApp. */
  deleteChat: (id: SpaceId, jid: string) => Promise<void>;
  /** Define (nome não-vazio) ou remove (`""`) o nome customizado do contato. */
  setChatName: (id: SpaceId, jid: string, name: string) => Promise<WaChat>;
  /** Assina mensagens ao vivo de uma conversa; retorna a função de cancelamento. */
  updateInbox: (
    id: SpaceId,
    jid: string,
    patch: {
      status?: WaInboxConversation["status"];
      department?: string;
      assigneeId?: string | null;
      tagNames?: string[];
    },
  ) => Promise<WaInboxConversation>;
  subscribeMessages: (id: SpaceId, jid: string, cb: MessageSub) => () => void;
}

const WhatsAppContext = createContext<WhatsAppContextValue | null>(null);

/**
 * Resumo enxuto (contas e total de não lidas) para quem fica sempre na tela —
 * sidebar e início (Feature-045.2). O contexto completo muda a cada evento do
 * SSE (mensagem, presença, status); este só quando o resumo muda.
 */
type WhatsAppSummary = Pick<WhatsAppContextValue, "accountIds" | "totalUnread">;
const WhatsAppSummaryContext = createContext<WhatsAppSummary | null>(null);

export function useWhatsApp(): WhatsAppContextValue {
  const ctx = useContext(WhatsAppContext);
  if (!ctx)
    throw new Error("useWhatsApp deve ser usado dentro de <WhatsAppProvider>.");
  return ctx;
}

export function useWhatsAppSummary(): WhatsAppSummary {
  const ctx = useContext(WhatsAppSummaryContext);
  if (!ctx)
    throw new Error(
      "useWhatsAppSummary deve ser usado dentro de <WhatsAppProvider>.",
    );
  return ctx;
}

export function WhatsAppProvider({
  children,
  isAdmin,
  currentUserId,
  activeSpace,
}: {
  children: React.ReactNode;
  isAdmin: boolean;
  currentUserId: string;
  /** Space ATIVO global do sistema (`getActiveSpaceId()`, resolvido no layout
   *  do painel) — a conta do Atendimento é SEMPRE esta, nunca escolhida
   *  livremente aqui dentro. Continua buscando as contas de TODOS os espaços
   *  com permissão de WhatsApp (`whatsappSpaces`) do usuário — isso alimenta
   *  o badge global de não-lidas (sidebar) e o card de status, que
   *  deliberadamente continuam agregando todos os espaços; só a conta
   *  EXIBIDA no Atendimento (`activeAccountId`) fica presa a `activeSpace`. */
  activeSpace: SpaceId | null;
}) {
  const [accountIds, setAccountIds] = useState<SpaceId[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [sessions, setSessions] = useState<Record<string, SessionInfo>>({});
  const [chats, setChats] = useState<Record<string, WaChat[]>>({});
  const [presences, setPresences] = useState<Record<string, WaPresenceValue>>(
    {},
  );
  const [viewing, setViewing] = useState(false);
  const [activeAccountId, setActiveAccountId] = useState<SpaceId | null>(
    activeSpace,
  );
  const [activeJid, setActiveJid] = useState<string | null>(null);
  const [newChat, setNewChat] = useState(false);
  const [accountsError, setAccountsError] = useState(false);
  const [sseStatus, setSseStatus] = useState<
    Record<string, "connecting" | "open" | "closed">
  >({});

  // Refs espelham o estado para uso dentro de handlers SSE sem closures velhas.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const activeAccRef = useRef(activeAccountId);
  activeAccRef.current = activeAccountId;
  const activeJidRef = useRef(activeJid);
  activeJidRef.current = activeJid;
  const chatsRef = useRef(chats);
  chatsRef.current = chats;

  const subs = useRef<Map<string, Set<MessageSub>>>(new Map());
  const presenceTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  // Ids de mensagem já contados como não-lida, por `${accountId}:${chatId}` —
  // evita contar de novo se o mesmo evento SSE chegar mais de uma vez
  // (replay/reconexão). Limpo sempre que a verdade do servidor chega
  // (upsertChat, markRead).
  const countedMessageIds = useRef<Map<string, Set<string>>>(new Map());

  const loadChats = useCallback(async (id: SpaceId) => {
    try {
      const list = await api.fetchChats(id);
      setChats((prev) => ({ ...prev, [id]: list }));
    } catch {
      setSessions((prev) => {
        const current = prev[id];
        if (!current || current.status !== "connected") return prev;
        return { ...prev, [id]: { ...current, status: "unknown" } };
      });
    }
  }, []);

  const applyAccounts = useCallback(
    (accs: WaAccount[]) => {
      // Preserva a referência do array quando o conjunto de ids não mudou —
      // o polling de fallback (a cada 15s) chama isto o tempo todo, e o efeito
      // do SSE depende de `accountIds` por identidade: uma referência nova a
      // cada chamada derrubava e recriava todos os EventSource a cada 15s.
      setAccountIds((prev) => {
        const next = accs.map((a) => a.id);
        const sameSet =
          prev.length === next.length && prev.every((id, i) => id === next[i]);
        return sameSet ? prev : next;
      });
      setLabels(Object.fromEntries(accs.map((a) => [a.id, a.label])));
      setSessions((prev) =>
        Object.fromEntries(
          accs.map((a) => [
            a.id,
            normalizeSession({
              // O /accounts não devolve QR (só o SSE e o /status devolvem):
              // preserva o que já está em memória para o código não sumir da
              // tela a cada reconciliação de 15s.
              qr: prev[a.id]?.qr,
              status: a.status,
              phone: a.phone,
              error: a.error,
              displayName: a.displayName,
              notify: a.notify,
            }),
          ]),
        ),
      );
      for (const a of accs) if (a.status === "connected") void loadChats(a.id);
    },
    [loadChats],
  );

  const upsertChat = useCallback((id: SpaceId, chat: WaChat) => {
    // A verdade do servidor chegou — reseta a contagem de não-lidas aplicada
    // localmente por applyIncomingMessage (evita divergir para sempre).
    countedMessageIds.current.delete(`${id}:${chat.id}`);
    setChats((prev) => {
      const list = prev[id] ? [...prev[id]] : [];
      const idx = list.findIndex((c) => c.id === chat.id);
      if (idx >= 0) list[idx] = chat;
      else list.push(chat);
      list.sort((a, b) => b.timestamp - a.timestamp);
      return { ...prev, [id]: list };
    });
  }, []);

  /**
   * Atualiza a lista de conversas (prévia/horário/contador) assim que uma
   * mensagem chega por SSE, sem esperar o evento "chat" separado do backend
   * — sem isto, a lista só refletia mensagens novas no próximo polling (até
   * 15s depois). Se o chat ainda não existe localmente (conversa nova),
   * busca a lista completa em vez de tentar fabricar os metadados aqui.
   */
  const applyIncomingMessage = useCallback(
    (id: SpaceId, message: WaMessage) => {
      setChats((prev) => {
        const list = prev[id];
        if (!list || !list.some((c) => c.id === message.chatId)) {
          void loadChats(id);
          return prev;
        }
        const updated = applyMessagePreview(list, message);
        const idx = updated.findIndex((c) => c.id === message.chatId);
        if (idx === -1) return { ...prev, [id]: updated };

        const isChatOpen =
          viewingRef.current &&
          activeAccRef.current === id &&
          activeJidRef.current === message.chatId;
        if (shouldCountUnread({ message, isChatOpen })) {
          const key = `${id}:${message.chatId}`;
          const seen = countedMessageIds.current.get(key) ?? new Set<string>();
          countedMessageIds.current.set(key, seen);
          if (!seen.has(message.id)) {
            seen.add(message.id);
            const chat = updated[idx]!;
            updated[idx] = { ...chat, unread: chat.unread + 1 };
          }
        }
        return { ...prev, [id]: updated };
      });
    },
    [loadChats],
  );

  useEffect(() => {
    const timers = presenceTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const setPresenceFor = useCallback((key: string, value: WaPresenceValue) => {
    setPresences((prev) => ({ ...prev, [key]: value }));
    const existing = presenceTimers.current.get(key);
    if (existing) clearTimeout(existing);
    if (value === "composing" || value === "recording") {
      const timer = setTimeout(() => {
        setPresences((prev) => ({ ...prev, [key]: "paused" }));
        presenceTimers.current.delete(key);
      }, PRESENCE_STALE_MS);
      presenceTimers.current.set(key, timer);
    } else {
      presenceTimers.current.delete(key);
    }
  }, []);

  const notify = useCallback((id: SpaceId, message: WaMessage) => {
    if (message.fromMe) return;
    if (sessionsRef.current[id]?.notify === false) return; // conta silenciada
    const chat = chatsRef.current[id]?.find((c) => c.id === message.chatId);
    if (chat?.muted) return; // conversa silenciada
    const focused =
      viewingRef.current &&
      activeAccRef.current === id &&
      activeJidRef.current === message.chatId;
    if (focused) return;
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(`WhatsApp · ${labelsRef.current[id] ?? id}`, {
          body: message.text || "Nova mensagem",
          tag: `${id}:${message.chatId}`,
        });
      } catch {
        /* ambiente sem suporte */
      }
    }
  }, []);

  /** Repete a busca de contas depois de uma falha (ação do banner de erro). */
  const retryAccounts = useCallback(() => {
    api
      .fetchAccounts()
      .then((accs) => {
        setAccountsError(false);
        applyAccounts(accs);
      })
      .catch(() => setAccountsError(true));
  }, [applyAccounts]);

  // 1) Carrega as contas permitidas uma vez.
  useEffect(() => {
    let cancelled = false;
    api
      .fetchAccounts()
      .then((accs) => {
        if (cancelled) return;
        setAccountsError(false);
        applyAccounts(accs);
      })
      .catch(() => {
        if (!cancelled) setAccountsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [applyAccounts]);

  // Fallback permanente: se o SSE cair, for bufferizado pelo proxy ou o gateway
  // reiniciar, o painel ainda reconcilia status e badges em poucos segundos.
  useEffect(() => {
    if (accountIds.length === 0) return;
    const interval = setInterval(() => {
      api
        .fetchAccounts()
        .then(applyAccounts)
        .catch(() => undefined);
    }, 15000);
    return () => clearInterval(interval);
  }, [accountIds.length, applyAccounts]);

  // 2) Assina o SSE de cada conta (QR, status, chats, mensagens) — vale mesmo com
  //    o painel fechado, para manter o badge de não-lidas e as notificações vivos.
  useEffect(() => {
    if (accountIds.length === 0) return;
    const sources: EventSource[] = [];
    for (const id of accountIds) {
      setSseStatus((prev) => ({ ...prev, [id]: "connecting" }));
      const es = new EventSource(`/api/painel/whatsapp/${id}/stream`);

      es.addEventListener("open", () => {
        setSseStatus((prev) => ({ ...prev, [id]: "open" }));
      });
      // O EventSource nativo já reconecta sozinho — só precisamos refletir a
      // queda na UI (banner de reconexão), não recriar a conexão manualmente.
      es.onerror = () => {
        setSseStatus((prev) => ({ ...prev, [id]: "closed" }));
      };

      es.addEventListener("status", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as {
          state: SessionInfo;
        };
        const state = normalizeSession(ev.state);
        setSessions((prev) => {
          if (
            state.status === "connected" &&
            prev[id]?.status !== "connected"
          ) {
            void loadChats(id);
          }
          return { ...prev, [id]: state };
        });
      });

      es.addEventListener("qr", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as { qr: string };
        setSessions((prev) => ({
          ...prev,
          [id]: normalizeSession({
            ...(prev[id] ?? { status: "qr_ready" }),
            status: "qr_ready",
            qr: ev.qr,
          }),
        }));
      });

      es.addEventListener("chat", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as { chat: WaChat };
        upsertChat(id, ev.chat);
      });

      es.addEventListener("chat-deleted", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as {
          chatId: string;
        };
        setChats((prev) => ({
          ...prev,
          [id]: (prev[id] ?? []).filter((c) => c.id !== ev.chatId),
        }));
        if (activeAccRef.current === id && activeJidRef.current === ev.chatId) {
          setActiveJid(null);
        }
      });

      es.addEventListener("message", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as {
          message: WaMessage;
        };
        subs.current
          .get(`${id}:${ev.message.chatId}`)
          ?.forEach((cb) => cb(ev.message));
        notify(id, ev.message);
        applyIncomingMessage(id, ev.message);
      });

      es.addEventListener("presence", (event) => {
        const ev = JSON.parse((event as MessageEvent).data) as {
          chatId: string;
          presence: WaPresenceValue;
        };
        setPresenceFor(`${id}:${ev.chatId}`, ev.presence);
      });

      sources.push(es);
    }
    return () => {
      for (const es of sources) es.close();
    };
  }, [
    accountIds,
    loadChats,
    upsertChat,
    notify,
    setPresenceFor,
    applyIncomingMessage,
  ]);

  // 3) Fallback por polling: se o SSE não chegar ao browser (ex.: proxy
  //    bufferizando o stream), enquanto uma conta está conectando/lendo QR o
  //    painel consulta o status a cada 2,5s — assim o QR e as transições
  //    aparecem mesmo sem o SSE. É só LEITURA (`GET /status`): nunca chama
  //    connect, então o polling não abre socket nem reinicia tentativa alguma.
  //    Para em `error`/`connected`/`disconnected` — antes girava para sempre.
  const hasTransitional = accountIds.some((id) =>
    isTransitionalStatus(sessions[id]?.status ?? "unknown"),
  );
  useEffect(() => {
    if (!hasTransitional) return;
    const interval = setInterval(() => {
      for (const id of accountIds) {
        const s = sessionsRef.current[id]?.status;
        if (!s || !isTransitionalStatus(s)) continue;
        api
          .fetchStatus(id)
          .then((state) => {
            const next = normalizeSession(state);
            setSessions((prev) => {
              if (
                next.status === "connected" &&
                prev[id]?.status !== "connected"
              ) {
                void loadChats(id);
              }
              return { ...prev, [id]: { ...prev[id], ...next } };
            });
          })
          .catch(() => undefined);
      }
    }, 2500);
    return () => clearInterval(interval);
  }, [hasTransitional, accountIds, loadChats]);

  // 4) Polling leve dos chats da conta ativa enquanto a aba de atendimento
  //    está montada — mantém lista/não-lidas atualizadas mesmo se o SSE não
  //    passar pelo proxy.
  useEffect(() => {
    if (!viewing || !activeAccountId) return;
    const interval = setInterval(() => {
      const id = activeAccRef.current;
      if (id && sessionsRef.current[id]?.status === "connected") {
        void loadChats(id);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [viewing, activeAccountId, loadChats]);

  // A conta ativa SEMPRE acompanha o Space ativo global — nunca escolhida
  // pelo usuário aqui dentro (era isso que `selectAccount`/`WhatsAppTabs`
  // faziam antes). Troca de Space em qualquer outra parte do painel (o
  // seletor global) propaga pra cá via `activeSpace` mudando de valor.
  useEffect(() => {
    setActiveAccountId(activeSpace);
    setActiveJid(null);
    setNewChat(false);
    if (
      activeSpace &&
      sessionsRef.current[activeSpace]?.status === "connected"
    ) {
      void loadChats(activeSpace);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSpace]);

  const openChat = useCallback((jid: string | null) => {
    setActiveJid(jid);
    setNewChat(false);
  }, []);

  const startNewChat = useCallback(() => {
    setNewChat(true);
    setActiveJid(null);
  }, []);

  /**
   * Registra o erro do gateway no estado da conta e o repropaga. Sem isto o
   * card ficava mostrando "Conectando…" enquanto o gateway já tinha parado —
   * o motivo real (ex.: 405) só existia nos logs do container.
   */
  const applyActionError = useCallback((id: SpaceId, err: unknown): never => {
    if (err instanceof api.WhatsAppApiError) {
      const state = err.state;
      setSessions((prev) => ({
        ...prev,
        [id]: normalizeSession({
          ...prev[id],
          ...(state ?? {}),
          status: "error",
          error: state?.error ?? err.toSessionError(),
        }),
      }));
    }
    throw err;
  }, []);

  const connect = useCallback(
    async (id: SpaceId) => {
      // Deixa o erro propagar — a UI (Configurações) o exibe em vez de falhar mudo.
      try {
        const state = await api.connectAccount(id);
        setSessions((prev) => ({
          ...prev,
          [id]: normalizeSession({ ...prev[id], ...state }),
        }));
      } catch (err) {
        applyActionError(id, err);
      }
    },
    [applyActionError],
  );

  /** Reset: apaga as credenciais desta conta e espera o QR novo. */
  const reset = useCallback(
    async (id: SpaceId) => {
      setSessions((prev) => ({
        ...prev,
        [id]: normalizeSession({
          ...prev[id],
          status: "resetting",
          qr: undefined,
        }),
      }));
      setChats((prev) => ({ ...prev, [id]: [] }));
      try {
        const state = await api.resetAccount(id);
        setSessions((prev) => ({
          ...prev,
          [id]: normalizeSession({ ...prev[id], ...state }),
        }));
      } catch (err) {
        applyActionError(id, err);
      }
    },
    [applyActionError],
  );

  const logout = useCallback(async (id: SpaceId) => {
    try {
      await api.logoutAccount(id);
    } finally {
      setSessions((prev) => ({ ...prev, [id]: { status: "disconnected" } }));
      setChats((prev) => ({ ...prev, [id]: [] }));
    }
  }, []);

  const markRead = useCallback(async (id: SpaceId, jid: string) => {
    countedMessageIds.current.delete(`${id}:${jid}`);
    setChats((prev) => ({
      ...prev,
      [id]: (prev[id] ?? []).map((c) =>
        c.id === jid ? { ...c, unread: 0 } : c,
      ),
    }));
    await api.markChatRead(id, jid);
  }, []);

  const send = useCallback(
    (id: SpaceId, jid: string, text: string, quotedId?: string) =>
      api.sendMessage(id, jid, text, quotedId),
    [],
  );

  const forwardMessage = useCallback(
    (id: SpaceId, mid: string, toJid: string) =>
      api.forwardMessage(id, mid, toJid),
    [],
  );

  const deleteMessage = useCallback(
    (id: SpaceId, jid: string, mid: string, mode: "me" | "everyone") =>
      api.deleteMessage(id, jid, mid, mode),
    [],
  );

  const react = useCallback(
    (id: SpaceId, jid: string, mid: string, emoji: string) =>
      api.reactToMessage(id, jid, mid, emoji),
    [],
  );

  const markChatUnread = useCallback(
    (id: SpaceId, jid: string) => api.markChatUnread(id, jid),
    [],
  );

  const setChatFlags = useCallback(
    (
      id: SpaceId,
      jid: string,
      patch: { muted?: boolean; pinned?: boolean; archived?: boolean },
    ) => api.setChatFlags(id, jid, patch),
    [],
  );

  const deleteChat = useCallback(
    (id: SpaceId, jid: string) => api.deleteChat(id, jid),
    [],
  );

  const setChatName = useCallback(
    (id: SpaceId, jid: string, name: string) => api.setChatName(id, jid, name),
    [],
  );

  const updateInbox = useCallback(
    async (
      id: SpaceId,
      jid: string,
      patch: {
        status?: WaInboxConversation["status"];
        department?: string;
        assigneeId?: string | null;
        tagNames?: string[];
      },
    ) => {
      const conversation = await api.updateInboxConversation(id, jid, patch);
      setChats((prev) => ({
        ...prev,
        [id]: (prev[id] ?? []).map((chat) =>
          chat.id === jid ? { ...chat, inbox: conversation } : chat,
        ),
      }));
      return conversation;
    },
    [],
  );

  const subscribeMessages = useCallback(
    (id: SpaceId, jid: string, cb: MessageSub) => {
      const key = `${id}:${jid}`;
      let set = subs.current.get(key);
      if (!set) {
        set = new Set();
        subs.current.set(key, set);
      }
      set.add(cb);
      return () => {
        set?.delete(cb);
        if (set && set.size === 0) subs.current.delete(key);
      };
    },
    [],
  );

  /** Rebusca as conversas da conta agora — ação do banner de reconexão. */
  const refreshChats = useCallback((id: SpaceId) => loadChats(id), [loadChats]);

  // Conversas arquivadas não contam no total (mesmo comportamento do WhatsApp).
  const totalUnread = useMemo(
    () =>
      Object.values(chats)
        .flat()
        .reduce((sum, c) => sum + (c.archived ? 0 : c.unread || 0), 0),
    [chats],
  );

  const value = useMemo<WhatsAppContextValue>(
    () => ({
      viewing,
      setViewing,
      isAdmin,
      currentUserId,
      accountIds,
      accountsError,
      retryAccounts,
      labelOf: (id) => sessions[id]?.displayName || labels[id] || id,
      statusOf: (id) => sessions[id]?.status ?? "unknown",
      phoneOf: (id) => sessions[id]?.phone,
      qrOf: (id) => sessions[id]?.qr,
      errorOf: (id) => sessions[id]?.error,
      sseStatusOf: (id) => sseStatus[id] ?? "connecting",
      refreshChats,
      chatsOf: (id) =>
        (chats[id] ?? [])
          .filter((c) => !c.archived)
          .sort((a, b) => {
            if (Boolean(a.pinned) !== Boolean(b.pinned)) {
              return a.pinned ? -1 : 1;
            }
            return b.timestamp - a.timestamp;
          }),
      archivedChatsOf: (id) => (chats[id] ?? []).filter((c) => c.archived),
      unreadOf: (id) =>
        (chats[id] ?? [])
          .filter((c) => !c.archived)
          .reduce((s, c) => s + (c.unread || 0), 0),
      totalUnread,
      presenceOf: (id, jid) => presences[`${id}:${jid}`],
      activeAccountId,
      activeJid,
      openChat,
      newChat,
      startNewChat,
      connect,
      reset,
      logout,
      markRead,
      send,
      forwardMessage,
      deleteMessage,
      react,
      markChatUnread,
      setChatFlags,
      deleteChat,
      setChatName,
      updateInbox,
      subscribeMessages,
    }),
    [
      viewing,
      isAdmin,
      currentUserId,
      accountIds,
      accountsError,
      retryAccounts,
      labels,
      sessions,
      sseStatus,
      refreshChats,
      chats,
      presences,
      totalUnread,
      activeAccountId,
      activeJid,
      newChat,
      openChat,
      startNewChat,
      connect,
      reset,
      logout,
      markRead,
      send,
      forwardMessage,
      deleteMessage,
      react,
      markChatUnread,
      setChatFlags,
      deleteChat,
      setChatName,
      updateInbox,
      subscribeMessages,
    ],
  );

  const summary = useMemo<WhatsAppSummary>(
    () => ({ accountIds, totalUnread }),
    [accountIds, totalUnread],
  );

  return (
    <WhatsAppSummaryContext.Provider value={summary}>
      <WhatsAppContext.Provider value={value}>
        {children}
      </WhatsAppContext.Provider>
    </WhatsAppSummaryContext.Provider>
  );
}
