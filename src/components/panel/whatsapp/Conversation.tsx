"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock3,
  Contact,
  FileText,
  Info,
  Loader2,
  MapPin,
  Pencil,
  RefreshCcw,
  VideoOff,
} from "lucide-react";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { fetchMessages, mediaUrl } from "@/lib/whatsapp/client";
import {
  chatDisplayName,
  formatStamp,
  isGroupJid,
  isLidJid,
  jidToDisplayPhone,
  jidToNumber,
  mediaLabel,
  senderLabel,
} from "@/lib/whatsapp/ui";
import {
  appendMessage,
  markMessageFailed,
  resolveMessage,
} from "@/lib/whatsapp/optimistic";
import type { WaMessage, WaMessageType } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { MessageComposer } from "./MessageComposer";
import { ContactAvatar } from "./ContactAvatar";
import { MessageMenu } from "./MessageMenu";
import { ForwardModal } from "./ForwardModal";
import { RenameContactModal } from "./RenameContactModal";
import { MediaLightbox } from "./MediaLightbox";
import { WaveAudio } from "./WaveAudio";

/** Conversa aberta: histórico (fetch) + mensagens ao vivo (assinatura SSE). */
export function Conversation({
  account,
  jid,
  showBack,
  onToggleDetails,
}: {
  account: SpaceId;
  jid: string;
  showBack?: boolean;
  /** Quando presente, mostra um botão no cabeçalho para abrir o painel de
   *  detalhes do contato/atendimento (usado em telas menores que xl). */
  onToggleDetails?: () => void;
}) {
  const {
    chatsOf,
    openChat,
    subscribeMessages,
    presenceOf,
    react,
    deleteMessage,
    send,
  } = useWhatsApp();
  const chat = chatsOf(account).find((c) => c.id === jid);
  const name = chatDisplayName(jid, chat?.name);
  const group = chat?.isGroup || isGroupJid(jid);
  const subtitle = group
    ? "Grupo"
    : jidToDisplayPhone(jid) ||
      (isLidJid(jid) ? "Número oculto pelo WhatsApp" : jidToNumber(jid));
  const [renaming, setRenaming] = useState(false);
  const presence = presenceOf(account, jid);
  const presenceLabel =
    presence === "composing"
      ? "digitando…"
      : presence === "recording"
        ? "gravando áudio…"
        : presence === "available"
          ? "online"
          : undefined;

  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** `false` quando o topo do histórico já foi alcançado. */
  const [hasOlder, setHasOlder] = useState(true);
  const [replyTo, setReplyTo] = useState<WaMessage | null>(null);
  const [forwardMsg, setForwardMsg] = useState<WaMessage | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  /** Última mensagem já exibida — evita rolar pro fim ao carregar as antigas. */
  const lastShownId = useRef<string | null>(null);
  /** `true` quando o usuário já está perto do fim da lista — só nesse caso uma
   *  mensagem nova arrasta o scroll junto (sem re-render, atualizado no onScroll). */
  const nearBottomRef = useRef(true);
  const NEAR_BOTTOM_PX = 120;
  /** Evita aplicar uma resposta de fetch desatualizada (troca de conversa ou
   *  retry manual que ficou pra trás). */
  const requestIdRef = useRef(0);

  // Ao trocar de conversa, descarta a resposta pendente da anterior.
  useEffect(() => {
    setReplyTo(null);
  }, [account, jid]);

  const handleReact = (m: WaMessage, emoji: string) => {
    void react(account, jid, m.id, emoji).catch(() => undefined);
  };

  const handleDelete = (m: WaMessage, mode: "me" | "everyone") => {
    const question =
      mode === "everyone"
        ? "Apagar esta mensagem para todos? Essa ação não pode ser desfeita."
        : "Apagar esta mensagem só para você?";
    if (!confirm(question)) return;
    void deleteMessage(account, jid, m.id, mode).catch(() =>
      alert("Não foi possível apagar a mensagem."),
    );
  };

  /** Carrega a página anterior à mensagem mais antiga já na tela. */
  const loadOlder = () => {
    const oldest = messages[0];
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    fetchMessages(account, jid, { before: oldest.timestamp })
      .then((older) => {
        setMessages((prev) => {
          const byId = new Map(older.map((m) => [m.id, m]));
          for (const m of prev) byId.set(m.id, m);
          // Página só com mensagens já conhecidas = chegamos ao início da
          // conversa (o corte por timestamp é inclusivo, então repetir a
          // borda é esperado).
          if (byId.size === prev.length) setHasOlder(false);
          return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp);
        });
      })
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  };

  /** Busca o histórico do zero — usado no mount/troca de conversa e no retry
   *  manual após falha. `requestIdRef` descarta respostas fora de ordem. */
  const loadMessages = useCallback(() => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(false);
    setHasOlder(true);
    fetchMessages(account, jid)
      .then((msgs) => {
        if (requestIdRef.current !== requestId) return;
        setMessages(msgs);
        setLoading(false);
      })
      .catch(() => {
        if (requestIdRef.current !== requestId) return;
        setLoading(false);
        setLoadError(true);
      });
  }, [account, jid]);

  useEffect(() => {
    loadMessages();

    const unsubscribe = subscribeMessages(account, jid, (m) => {
      setMessages((prev) => {
        const idx = prev.findIndex((x) => x.id === m.id);
        if (idx === -1) return [...prev, m];
        // Substitui (não só adiciona) — cobre updates de status de leitura
        // chegando por SSE numa mensagem que já está na tela.
        const next = [...prev];
        next[idx] = m;
        return next;
      });
    });

    return unsubscribe;
  }, [account, jid, subscribeMessages, loadMessages]);

  const addOptimisticMessage = useCallback((m: WaMessage) => {
    setMessages((prev) => appendMessage(prev, m));
  }, []);

  const resolveOptimisticMessage = useCallback(
    (tempId: string, real: WaMessage) => {
      setMessages((prev) => resolveMessage(prev, tempId, real));
    },
    [],
  );

  const failOptimisticMessage = useCallback((tempId: string) => {
    setMessages((prev) => markMessageFailed(prev, tempId));
  }, []);

  /** Reenvia uma mensagem de texto que falhou (ação da bolha com erro). */
  const retryMessage = (m: WaMessage) => {
    setMessages((prev) =>
      prev.map((x) =>
        x.id === m.id ? { ...x, pending: true, failed: false } : x,
      ),
    );
    // Mesmo id da bolha: se o primeiro envio na verdade saiu, o gateway
    // devolve o mesmo resultado em vez de mandar de novo.
    void send(account, jid, m.text, m.quotedId, m.id)
      .then((real) => resolveOptimisticMessage(m.id, real))
      .catch(() => failOptimisticMessage(m.id));
  };

  const onListScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    nearBottomRef.current =
      el.scrollHeight - (el.scrollTop + el.clientHeight) < NEAR_BOTTOM_PX;
  };

  // Rola pro fim na carga inicial, quando é mensagem própria, ou quando o
  // usuário já está perto do fim — preserva a posição de quem está lendo
  // histórico antigo quando chega mensagem nova (SSE/polling). Carregar
  // histórico antigo (ou receber só um update de status) não muda o id da
  // última mensagem, então não entra aqui.
  useEffect(() => {
    const last = messages[messages.length - 1];
    const lastId = last?.id ?? null;
    if (lastId === lastShownId.current) return;
    const isInitialLoad = lastShownId.current === null;
    lastShownId.current = lastId;
    if (isInitialLoad || last?.fromMe || nearBottomRef.current) {
      bottomRef.current?.scrollIntoView({
        behavior: isInitialLoad ? "auto" : "smooth",
      });
    }
  }, [messages]);

  // Polling de segurança: se o SSE não chegar (proxy bufferizando), busca as
  // mensagens da conversa a cada 4s e mescla as novas (sem descartar nada).
  useEffect(() => {
    const poll = setInterval(() => {
      fetchMessages(account, jid)
        .then((msgs) => {
          setMessages((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]));
            let changed = false;
            for (const m of msgs) {
              // Compara o conteúdo, não só a quantidade: recibo de leitura,
              // reação e "apagada" chegam como update da mesma mensagem, e
              // olhar só o tamanho da lista descartava todos eles.
              const known = byId.get(m.id);
              if (!known || !sameMessage(known, m)) changed = true;
              byId.set(m.id, m);
            }
            if (!changed) return prev;
            return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp);
          });
        })
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(poll);
  }, [account, jid]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/10 bg-navy-950/30 px-3 py-2">
        {showBack && (
          <button
            type="button"
            onClick={() => openChat(null)}
            aria-label="Voltar"
            className="rounded-lg p-1 text-navy-100/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <ContactAvatar
          account={account}
          jid={jid}
          name={name}
          isGroup={group}
          size={32}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <p className="truncate text-sm font-medium text-white">{name}</p>
            {chat && (
              <button
                type="button"
                onClick={() => setRenaming(true)}
                aria-label="Renomear contato"
                title="Renomear contato"
                className="shrink-0 rounded p-0.5 text-navy-100/40 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Pencil className="h-3 w-3" />
              </button>
            )}
          </div>
          <p
            className={cn(
              "truncate text-[11px]",
              presenceLabel ? "text-emerald-300" : "text-navy-100/40",
            )}
          >
            {presenceLabel ?? subtitle}
          </p>
        </div>
        {onToggleDetails && (
          <button
            type="button"
            onClick={onToggleDetails}
            aria-label="Detalhes do atendimento"
            title="Detalhes do atendimento"
            className="ml-auto rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Info className="h-4 w-4" />
          </button>
        )}
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={onListScroll}
        className="flex-1 space-y-1.5 overflow-y-auto bg-whatsapp-bg bg-wa-wallpaper px-3 py-3"
      >
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-navy-100/30" />
          </div>
        ) : loadError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <AlertCircle className="h-8 w-8 text-red-400/70" />
            <p className="text-xs text-navy-100/50">
              Não foi possível carregar as mensagens.
            </p>
            <button
              type="button"
              onClick={loadMessages}
              className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              <RefreshCcw className="h-3.5 w-3.5" />
              Tentar novamente
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-xs text-navy-100/40">
              Nenhuma mensagem nesta conversa.
            </p>
          </div>
        ) : (
          <>
            {hasOlder && (
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  onClick={loadOlder}
                  disabled={loadingOlder}
                  className="flex items-center gap-1.5 rounded-full bg-navy-800/80 px-3 py-1 text-[11px] font-medium text-navy-100/60 transition-colors hover:text-white disabled:opacity-60"
                >
                  {loadingOlder && <Loader2 className="h-3 w-3 animate-spin" />}
                  {loadingOlder
                    ? "Carregando…"
                    : "Carregar mensagens anteriores"}
                </button>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const showDaySeparator =
                !prev || !isSameDay(prev.timestamp, m.timestamp);
              // Rabinho e rótulo de autoria só no primeiro balão de cada
              // sequência do mesmo remetente — reduz repetição visual numa
              // sequência longa. Em grupos, uma troca de participante conta
              // como novo remetente mesmo com fromMe igual (duas pessoas
              // diferentes mandando mensagem, nenhuma delas é "fromMe").
              const senderChanged =
                !prev ||
                prev.fromMe !== m.fromMe ||
                (m.fromMe
                  ? prev.senderUserId !== m.senderUserId ||
                    prev.senderType !== m.senderType
                  : prev.pushName !== m.pushName);
              const isFirstInGroup = showDaySeparator || senderChanged;
              return (
                <Fragment key={m.id}>
                  {showDaySeparator && <DaySeparator timestamp={m.timestamp} />}
                  <Bubble
                    account={account}
                    message={m}
                    chatName={name}
                    showTail={isFirstInGroup}
                    showSenderLabel={isFirstInGroup}
                    isGroupChat={group}
                    onReply={() => setReplyTo(m)}
                    onForward={() => setForwardMsg(m)}
                    onReact={(emoji) => handleReact(m, emoji)}
                    onDelete={(mode) => handleDelete(m, mode)}
                    onRetry={
                      m.failed && m.type === "text"
                        ? () => retryMessage(m)
                        : undefined
                    }
                  />
                </Fragment>
              );
            })}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      <MessageComposer
        account={account}
        jid={jid}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onOptimisticMessage={addOptimisticMessage}
        onMessageResolved={resolveOptimisticMessage}
        onMessageFailed={failOptimisticMessage}
      />

      {forwardMsg && (
        <ForwardModal
          account={account}
          message={forwardMsg}
          onClose={() => setForwardMsg(null)}
        />
      )}

      {renaming && chat && (
        <RenameContactModal
          account={account}
          chat={chat}
          onClose={() => setRenaming(false)}
        />
      )}
    </div>
  );
}

const MEDIA_TYPES: WaMessageType[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
];

function DaySeparator({ timestamp }: { timestamp: number }) {
  return (
    <div className="flex justify-center py-1">
      <span className="rounded-full bg-navy-800/80 px-3 py-1 text-[11px] font-medium text-navy-100/60">
        {formatDayLabel(timestamp)}
      </span>
    </div>
  );
}

/**
 * Compara os campos que mudam depois da mensagem criada (o conteúdo em si
 * nunca muda). Usado para decidir se a lista precisa ser reconstruída.
 */
function sameMessage(a: WaMessage, b: WaMessage): boolean {
  return (
    // Texto/tipo mudam quando o placeholder ganha o conteúdo decifrado ou
    // quando quem enviou edita — sem isto o polling não percebia nenhum dos dois.
    a.type === b.type &&
    a.text === b.text &&
    a.editedAt === b.editedAt &&
    a.ackStatus === b.ackStatus &&
    Boolean(a.deleted) === Boolean(b.deleted) &&
    JSON.stringify(a.reactions ?? []) === JSON.stringify(b.reactions ?? [])
  );
}

function isSameDay(tsA: number, tsB: number): boolean {
  const a = new Date(tsA * 1000);
  const b = new Date(tsB * 1000);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "Hoje"/"Ontem"/data por extenso — mesmo critério do separador do WhatsApp. */
function formatDayLabel(timestamp: number): string {
  const nowSeconds = Date.now() / 1000;
  if (isSameDay(timestamp, nowSeconds)) return "Hoje";
  if (isSameDay(timestamp, nowSeconds - 86400)) return "Ontem";
  const d = new Date(timestamp * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: sameYear ? undefined : "numeric",
  });
}

function Bubble({
  account,
  message,
  chatName,
  showTail,
  showSenderLabel,
  isGroupChat,
  onReply,
  onForward,
  onReact,
  onDelete,
  onRetry,
}: {
  account: SpaceId;
  message: WaMessage;
  chatName: string;
  showTail: boolean;
  /** Só no primeiro balão de cada sequência do mesmo remetente. */
  showSenderLabel: boolean;
  isGroupChat: boolean;
  onReply: () => void;
  onForward: () => void;
  onReact: (emoji: string) => void;
  onDelete: (mode: "me" | "everyone") => void;
  /** Presente só em mensagens de texto que falharam — reenvia com o mesmo texto. */
  onRetry?: () => void;
}) {
  const isMedia = MEDIA_TYPES.includes(message.type);
  const url = isMedia ? mediaUrl(account, message.id) : "";
  const reactions = dedupeReactions(message.reactions);
  const [videoErrored, setVideoErrored] = useState(false);
  const hasLocation =
    message.type === "location" &&
    message.latitude != null &&
    message.longitude != null;
  // Mensagens antigas (antes deste campo existir) não têm nome/telefone
  // extraído do vCard — cai no rótulo genérico em vez de um card vazio.
  const hasContact =
    message.type === "contact" &&
    Boolean(message.contactName || message.contactPhone);
  // Enviada: rótulo de autoria (atendente/automação) — mensagens antigas sem
  // dado gravado ficam sem rótulo (fallback explícito, não inventa autor).
  // Recebida: nome do participante, só em grupos (1:1 já identifica no
  // cabeçalho — repetir por balão seria ruído).
  const label = message.fromMe
    ? senderLabel(message)
    : isGroupChat
      ? message.pushName
      : null;

  return (
    <div
      className={cn(
        "group flex items-start gap-1",
        message.fromMe ? "justify-end" : "justify-start",
      )}
    >
      {message.fromMe &&
        !message.deleted &&
        !message.pending &&
        !message.failed && (
          <MessageMenu
            message={message}
            align="right"
            onReply={onReply}
            onForward={onForward}
            onReact={onReact}
            onDeleteMe={() => onDelete("me")}
            onDeleteEveryone={() => onDelete("everyone")}
          />
        )}

      <div
        className={cn(
          "relative max-w-[80%] rounded-2xl px-2.5 py-1.5 text-sm",
          message.fromMe
            ? "rounded-br-sm bg-whatsapp-sent text-white"
            : "rounded-bl-sm bg-whatsapp-received text-navy-50",
          reactions.length > 0 && "mb-2",
        )}
      >
        {showTail && <BubbleTail fromMe={message.fromMe} />}

        {showSenderLabel && label && (
          <p
            className={cn(
              "mb-0.5 truncate text-[11px] font-semibold",
              message.fromMe ? "text-white/70" : "text-emerald-300/90",
            )}
          >
            {label}
          </p>
        )}

        {message.quotedId && (
          <div
            className={cn(
              "mb-1 rounded-lg border-l-4 bg-black/15 px-2 py-1 text-xs",
              message.fromMe ? "border-white/40" : "border-emerald-400/60",
            )}
          >
            <p className="font-medium opacity-80">
              {message.quotedFromMe ? "Você" : chatName}
            </p>
            <p className="truncate opacity-70">
              {message.quotedText || "Mensagem"}
            </p>
          </div>
        )}

        {message.deleted ? (
          <span className="italic opacity-70">Mensagem apagada</span>
        ) : (
          <>
            {message.linkPreview && (
              <a
                href={normalizeUrl(message.linkPreview.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="mb-1 flex gap-2 overflow-hidden rounded-lg bg-black/15 p-1.5 transition-colors hover:bg-black/25"
              >
                {message.linkPreview.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={message.linkPreview.thumbnail}
                    alt=""
                    className="h-14 w-14 shrink-0 rounded-md object-cover"
                  />
                )}
                <div className="min-w-0 flex-1 py-0.5">
                  {message.linkPreview.title && (
                    <p className="truncate text-xs font-semibold">
                      {message.linkPreview.title}
                    </p>
                  )}
                  {message.linkPreview.description && (
                    <p className="line-clamp-2 text-[11px] opacity-70">
                      {message.linkPreview.description}
                    </p>
                  )}
                  <p className="truncate text-[10px] opacity-50">
                    {message.linkPreview.url}
                  </p>
                </div>
              </a>
            )}

            {message.pending && isMedia ? (
              <div className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 text-navy-100/70">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span className="truncate text-xs">Enviando…</span>
              </div>
            ) : message.type === "image" || message.type === "sticker" ? (
              <MediaLightbox src={url} alt={message.fileName || "imagem"} />
            ) : message.type === "video" ? (
              videoErrored ? (
                <div className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 text-navy-100/70">
                  <VideoOff className="h-4 w-4 shrink-0" />
                  <span className="text-xs italic">Vídeo indisponível</span>
                </div>
              ) : (
                <video
                  src={url}
                  controls
                  onError={() => setVideoErrored(true)}
                  className="max-h-72 max-w-full rounded-lg"
                />
              )
            ) : message.type === "audio" ? (
              <WaveAudio src={url} fromMe={message.fromMe} />
            ) : message.type === "document" ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 underline-offset-2 hover:underline"
              >
                <FileText className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {message.fileName || "documento"}
                </span>
              </a>
            ) : hasLocation ? (
              <a
                href={`https://www.google.com/maps?q=${message.latitude},${message.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 underline-offset-2 hover:underline"
              >
                <MapPin className="h-4 w-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate">
                    {message.locationName || "Localização compartilhada"}
                  </span>
                  {message.locationAddress && (
                    <span className="block truncate text-[11px] opacity-70">
                      {message.locationAddress}
                    </span>
                  )}
                </span>
              </a>
            ) : hasContact ? (
              <div className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2">
                <Contact className="h-4 w-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {message.contactName || "Contato compartilhado"}
                  </span>
                  {message.contactPhone && (
                    <span className="block truncate text-[11px] opacity-70">
                      {message.contactPhone}
                    </span>
                  )}
                  {message.contactCount && message.contactCount > 1 && (
                    <span className="block text-[10px] opacity-50">
                      +{message.contactCount - 1} contato
                      {message.contactCount - 1 > 1 ? "s" : ""}
                    </span>
                  )}
                </span>
              </div>
            ) : null}

            {message.text ? (
              <p
                className={cn(
                  "whitespace-pre-wrap break-words",
                  isMedia && "mt-1",
                )}
              >
                {renderFormattedText(message.text)}
              </p>
            ) : (
              !isMedia &&
              !hasLocation &&
              !hasContact && (
                <span className="italic opacity-70">
                  {mediaLabel(message.type)}
                </span>
              )
            )}
          </>
        )}

        <span
          className={cn(
            "ml-2 inline-flex items-center gap-0.5 align-bottom text-[10px]",
            message.fromMe ? "text-white/60" : "text-navy-100/40",
          )}
        >
          {message.editedAt && !message.deleted && (
            <span className="italic">editada ·</span>
          )}
          {formatStamp(message.timestamp)}
          {message.fromMe && message.failed ? (
            onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                title="Falha ao enviar — toque para tentar novamente"
                aria-label="Falha ao enviar — tentar novamente"
                className="rounded-full p-0.5 text-red-300 transition-colors hover:text-red-200"
              >
                <AlertCircle className="h-3.5 w-3.5" />
              </button>
            ) : (
              <span title="Falha ao enviar">
                <AlertCircle className="h-3.5 w-3.5 text-red-300" />
              </span>
            )
          ) : message.fromMe && message.pending ? (
            <Clock3 className="h-3 w-3 text-white/50" />
          ) : (
            message.fromMe && <AckIcon status={message.ackStatus} />
          )}
        </span>

        {reactions.length > 0 && (
          <div className="absolute -bottom-2.5 right-2 flex items-center gap-0.5 rounded-full border border-navy-950 bg-navy-800 px-1.5 py-0.5 text-xs shadow">
            {reactions.map((e) => (
              <span key={e}>{e}</span>
            ))}
          </div>
        )}
      </div>

      {!message.fromMe && !message.deleted && (
        <MessageMenu
          message={message}
          align="left"
          onReply={onReply}
          onForward={onForward}
          onReact={onReact}
          onDeleteMe={() => onDelete("me")}
        />
      )}
    </div>
  );
}

/** Emojis únicos das reações (sem contar repetição), no máximo 3. */
function dedupeReactions(reactions?: WaMessage["reactions"]): string[] {
  if (!reactions || reactions.length === 0) return [];
  const unique: string[] = [];
  for (const r of reactions) {
    if (!unique.includes(r.emoji)) unique.push(r.emoji);
  }
  return unique.slice(0, 3);
}

/** ✓ enviada/entregue ao servidor · ✓✓ cinza entregue · ✓✓ azul lida. */
function AckIcon({ status }: { status?: number }) {
  if (status !== undefined && status >= 4) {
    return <CheckCheck className="h-3.5 w-3.5 text-whatsapp-tick" />;
  }
  if (status === 3) {
    return <CheckCheck className="h-3.5 w-3.5 text-white/60" />;
  }
  return <Check className="h-3.5 w-3.5 text-white/60" />;
}

/**
 * Rabinho do balão — losango rotacionado 45° com metade escondida atrás do
 * balão (z-index negativo dentro do container `relative`, que já é a
 * própria bolha), só a ponta externa aparece. O losango é simétrico, então
 * o mesmo shape serve pros dois lados — só a posição (direita/esquerda) muda.
 */
function BubbleTail({ fromMe }: { fromMe: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -z-10 bottom-0.5 h-3 w-3 rotate-45",
        fromMe ? "-right-1 bg-whatsapp-sent" : "-left-1 bg-whatsapp-received",
      )}
    />
  );
}

/** Padrões do WhatsApp: *negrito*, _itálico_, ~tachado~, ```código```. */
const FORMAT_REGEX = /(```[^`]+```|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;

function renderFormattedText(text: string): React.ReactNode {
  return text.split(FORMAT_REGEX).map((part, i) => {
    if (part.startsWith("```") && part.endsWith("```") && part.length > 6) {
      return (
        <code
          key={i}
          className="rounded bg-black/20 px-1 py-0.5 font-mono text-[0.85em]"
        >
          {part.slice(3, -3)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <strong key={i}>{part.slice(1, -1)}</strong>;
    }
    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("~") && part.endsWith("~") && part.length > 2) {
      return (
        <span key={i} className="line-through">
          {part.slice(1, -1)}
        </span>
      );
    }
    return part;
  });
}

function normalizeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}
