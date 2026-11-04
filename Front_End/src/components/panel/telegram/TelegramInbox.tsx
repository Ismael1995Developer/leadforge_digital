"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { AlertCircle, Loader2, SendHorizontal } from "lucide-react";
import { FaTelegram } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getSpace } from "@backend/lib/spaces/config";
import {
  fetchTelegramConversations,
  fetchTelegramMessages,
  sendTelegramMessage,
  telegramLiveUrl,
  TelegramApiError,
  type TgConversationSummary,
  type TgInboxMessage,
} from "@backend/lib/telegram/account/client";
import { Button } from "@frontend/components/ui/Button";

/** Chat de texto da conta Telegram, no mesmo painel do atendimento. */
export function TelegramInbox({
  account,
  connected,
}: {
  account: SpaceId;
  connected: boolean;
}) {
  const [conversations, setConversations] = useState<TgConversationSummary[]>(
    [],
  );
  const [peerId, setPeerId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TgInboxMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const spaceName = getSpace(account).name;

  const loadList = useCallback(async () => {
    try {
      const data = await fetchTelegramConversations(account);
      setConversations(data.conversations);
      setListError(null);
    } catch (error) {
      setListError(
        error instanceof Error
          ? error.message
          : "Não foi possível carregar as conversas.",
      );
    } finally {
      setLoadingList(false);
    }
  }, [account]);

  const loadMessages = useCallback(
    async (peer: string) => {
      try {
        const data = await fetchTelegramMessages(account, peer);
        setMessages(data.messages);
      } catch (error) {
        setSendError(
          error instanceof Error
            ? error.message
            : "Não foi possível carregar o histórico.",
        );
      } finally {
        setLoadingMessages(false);
      }
    },
    [account],
  );

  useEffect(() => {
    setLoadingList(true);
    setPeerId(null);
    setMessages([]);
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!peerId) return;
    setLoadingMessages(true);
    void loadMessages(peerId);
  }, [peerId, loadMessages]);

  useEffect(() => {
    const es = new EventSource(telegramLiveUrl(account));
    const refresh = () => {
      void loadList();
      if (peerId) void loadMessages(peerId);
    };
    es.addEventListener("message", refresh);
    es.addEventListener("sync", refresh);
    const poll = setInterval(refresh, 4000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [account, peerId, loadList, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const open = conversations.find((item) => item.peerId === peerId);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!peerId || !text || sending || !connected) return;
    setSending(true);
    setSendError(null);
    try {
      const message = await sendTelegramMessage(
        account,
        peerId,
        text,
        crypto.randomUUID(),
      );
      setDraft("");
      setMessages((current) =>
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message],
      );
      void loadList();
    } catch (error) {
      if (error instanceof TelegramApiError && error.code === "FLOOD_WAIT") {
        const wait = error.retryAfterSeconds;
        setSendError(
          wait
            ? `O Telegram pediu para esperar ${wait} s antes de enviar.`
            : "O Telegram pediu para esperar antes de enviar.",
        );
      } else {
        setSendError(
          error instanceof Error ? error.message : "Falha ao enviar.",
        );
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <aside
        className={cn(
          "w-full min-w-0 flex-col border-r border-white/10 md:flex md:w-80 md:shrink-0",
          peerId ? "hidden" : "flex",
        )}
      >
        <div className="flex items-center gap-2 border-b border-white/10 bg-whatsapp-header px-3 py-2 text-sm text-white">
          <FaTelegram className="h-4 w-4" aria-hidden />
          <span className="truncate">{spaceName}</span>
        </div>
        {!connected && (
          <p className="px-3 py-2 text-xs text-amber-200/90">
            Conta desconectada. Conecte em Configurações para enviar.
          </p>
        )}
        {loadingList ? (
          <p className="flex items-center gap-2 px-3 py-4 text-sm text-navy-100/50">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
          </p>
        ) : listError ? (
          <p role="alert" className="px-3 py-4 text-sm text-red-300">
            {listError}
          </p>
        ) : conversations.length === 0 ? (
          <p className="px-3 py-4 text-sm text-navy-100/50">
            Nenhuma conversa privada ainda.
          </p>
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {conversations.map((item) => (
              <li key={item.peerId}>
                <button
                  type="button"
                  onClick={() => setPeerId(item.peerId)}
                  className={cn(
                    "flex w-full flex-col gap-0.5 px-3 py-3 text-left hover:bg-white/5",
                    item.peerId === peerId && "bg-white/10",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-white">
                      {item.name}
                    </span>
                    {item.unreadCount > 0 && (
                      <span className="rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold text-white">
                        {item.unreadCount > 99 ? "99+" : item.unreadCount}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-navy-100/50">
                    {item.handle ? `@${item.handle}` : item.preview}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section
        className={cn(
          "min-w-0 flex-1 flex-col",
          peerId ? "flex" : "hidden md:flex",
        )}
      >
        {!peerId ? (
          <p className="m-auto text-sm text-navy-100/40">
            Escolha uma conversa.
          </p>
        ) : (
          <>
            <header className="flex items-center gap-2 border-b border-white/10 bg-whatsapp-header px-4 py-3 text-sm font-medium text-white">
              <button
                type="button"
                className="md:hidden"
                onClick={() => setPeerId(null)}
              >
                Conversas
              </button>
              <span className="truncate">{open?.name ?? peerId}</span>
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
              {loadingMessages && (
                <p className="flex items-center gap-2 text-sm text-navy-100/50">
                  <Loader2 className="h-4 w-4 animate-spin" /> Carregando
                  histórico…
                </p>
              )}
              {messages.map((message) => {
                const mine = message.direction === "OUTBOUND";
                const failed = message.deliveryStatus === "FAILED";
                return (
                  <div
                    key={message.id}
                    className={cn(
                      "flex",
                      mine ? "justify-end" : "justify-start",
                    )}
                  >
                    <div
                      className={cn(
                        "relative max-w-[75%] rounded-lg px-3 py-2 text-sm text-white",
                        mine ? "bg-whatsapp-sent" : "bg-whatsapp-received",
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words">
                        {message.text}
                      </p>
                      <p
                        className={cn(
                          "mt-1 text-[10px]",
                          mine ? "text-white/60" : "text-navy-100/40",
                        )}
                      >
                        {new Date(message.sentAt).toLocaleString("pt-BR", {
                          hour: "2-digit",
                          minute: "2-digit",
                          day: "2-digit",
                          month: "2-digit",
                        })}
                        {failed ? " · não enviada" : ""}
                      </p>
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
            {sendError && (
              <p
                role="alert"
                className="flex items-center gap-2 px-4 pb-1 text-xs text-red-300"
              >
                <AlertCircle className="h-3.5 w-3.5" /> {sendError}
              </p>
            )}
            <form
              onSubmit={onSubmit}
              className="flex items-end gap-2 border-t border-white/10 p-3"
            >
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={1}
                disabled={!connected || sending}
                placeholder={
                  connected ? "Escreva uma mensagem" : "Conta desconectada"
                }
                className="max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <Button
                type="submit"
                disabled={!connected || sending || !draft.trim()}
                aria-label="Enviar"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <SendHorizontal className="h-4 w-4" />
                )}
              </Button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
