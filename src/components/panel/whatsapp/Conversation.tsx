"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CheckCheck, FileText, Loader2 } from "lucide-react";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { fetchMessages, mediaUrl } from "@/lib/whatsapp/client";
import { formatStamp, isGroupJid, jidToNumber } from "@/lib/whatsapp/ui";
import type { WaMessage, WaMessageType } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { MessageComposer } from "./MessageComposer";
import { ContactAvatar } from "./ContactAvatar";

/** Conversa aberta: histórico (fetch) + mensagens ao vivo (assinatura SSE). */
export function Conversation({
  account,
  jid,
  showBack,
}: {
  account: SpaceId;
  jid: string;
  showBack?: boolean;
}) {
  const { chatsOf, openChat, subscribeMessages, presenceOf } = useWhatsApp();
  const chat = chatsOf(account).find((c) => c.id === jid);
  const name = chat?.name || jidToNumber(jid);
  const group = chat?.isGroup || isGroupJid(jid);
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
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchMessages(account, jid)
      .then((msgs) => {
        if (active) {
          setMessages(msgs);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });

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

    return () => {
      active = false;
      unsubscribe();
    };
  }, [account, jid, subscribeMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Polling de segurança: se o SSE não chegar (proxy bufferizando), busca as
  // mensagens da conversa a cada 4s e mescla as novas (sem descartar nada).
  useEffect(() => {
    const poll = setInterval(() => {
      fetchMessages(account, jid)
        .then((msgs) => {
          setMessages((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]));
            for (const m of msgs) byId.set(m.id, m);
            if (byId.size === prev.length) return prev;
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
          <p className="truncate text-sm font-medium text-white">{name}</p>
          <p
            className={cn(
              "truncate text-[11px]",
              presenceLabel ? "text-emerald-300" : "text-navy-100/40",
            )}
          >
            {presenceLabel ?? jidToNumber(jid)}
          </p>
        </div>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto px-3 py-3">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-navy-100/30" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-xs text-navy-100/40">
              Nenhuma mensagem nesta conversa.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <Bubble key={m.id} account={account} message={m} />
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <MessageComposer account={account} jid={jid} />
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

function Bubble({
  account,
  message,
}: {
  account: SpaceId;
  message: WaMessage;
}) {
  const isMedia = MEDIA_TYPES.includes(message.type);
  const url = isMedia ? mediaUrl(account, message.id) : "";

  return (
    <div
      className={cn("flex", message.fromMe ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-2.5 py-1.5 text-sm",
          message.fromMe
            ? "rounded-br-sm bg-emerald-600 text-white"
            : "rounded-bl-sm bg-navy-800 text-navy-50",
        )}
      >
        {message.type === "image" || message.type === "sticker" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={message.fileName || "imagem"}
            loading="lazy"
            className="max-h-72 max-w-full rounded-lg"
          />
        ) : message.type === "video" ? (
          <video
            src={url}
            controls
            className="max-h-72 max-w-full rounded-lg"
          />
        ) : message.type === "audio" ? (
          <audio src={url} controls className="w-56 max-w-full" />
        ) : message.type === "document" ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 underline-offset-2 hover:underline"
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span className="truncate">{message.fileName || "documento"}</span>
          </a>
        ) : null}

        {message.text ? (
          <p
            className={cn("whitespace-pre-wrap break-words", isMedia && "mt-1")}
          >
            {message.text}
          </p>
        ) : (
          !isMedia && (
            <span className="italic opacity-70">
              {mediaLabel(message.type)}
            </span>
          )
        )}

        <span
          className={cn(
            "ml-2 inline-flex items-center gap-0.5 align-bottom text-[10px]",
            message.fromMe ? "text-white/60" : "text-navy-100/40",
          )}
        >
          {formatStamp(message.timestamp)}
          {message.fromMe && <AckIcon status={message.ackStatus} />}
        </span>
      </div>
    </div>
  );
}

/** ✓ enviada/entregue ao servidor · ✓✓ cinza entregue · ✓✓ azul lida. */
function AckIcon({ status }: { status?: number }) {
  if (status !== undefined && status >= 4) {
    return <CheckCheck className="h-3.5 w-3.5 text-sky-300" />;
  }
  if (status === 3) {
    return <CheckCheck className="h-3.5 w-3.5 text-white/60" />;
  }
  return <Check className="h-3.5 w-3.5 text-white/60" />;
}

function mediaLabel(type: WaMessageType): string {
  const map: Record<WaMessageType, string> = {
    text: "Mensagem",
    image: "📷 Imagem",
    video: "🎬 Vídeo",
    audio: "🎙️ Áudio",
    document: "📄 Documento",
    sticker: "🩷 Figurinha",
    location: "📍 Localização",
    contact: "👤 Contato",
    other: "Mensagem não suportada",
  };
  return map[type];
}
