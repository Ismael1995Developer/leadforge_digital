"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, SendHorizontal, X } from "lucide-react";
import { useDropzone } from "react-dropzone";
import { toast } from "sonner";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { sendMedia, sendPresence, sendVoice } from "@/lib/whatsapp/client";
import {
  createOptimisticMediaMessage,
  createOptimisticTextMessage,
} from "@/lib/whatsapp/optimistic";
import type { WaMessage } from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { QuickReplyPicker } from "./QuickReplyPicker";
import { EmojiPicker } from "./EmojiPicker";
import { VoiceRecorder } from "./VoiceRecorder";

// Não manda "digitando" a cada tecla — só de novo depois desse intervalo.
const COMPOSING_THROTTLE_MS = 2000;
// Sem nova tecla por esse tempo, avisa que parou de digitar.
const PAUSED_AFTER_MS = 3000;

const ACCEPTED_MEDIA = {
  "image/*": [],
  "video/*": [],
  "audio/*": [],
  "application/pdf": [".pdf"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    ".xlsx",
  ],
  "text/csv": [".csv"],
  "text/plain": [".txt"],
  "application/zip": [".zip"],
};

/** Compositor: texto (Enter envia), atalhos, emojis, anexo de arquivo e nota de voz. */
export function MessageComposer({
  account,
  jid,
  replyTo,
  onCancelReply,
  onOptimisticMessage,
  onMessageResolved,
  onMessageFailed,
}: {
  account: SpaceId;
  jid: string;
  replyTo?: WaMessage | null;
  onCancelReply?: () => void;
  /** Chamado com uma mensagem provisória assim que o envio começa — mostra
   *  feedback imediato antes do eco do servidor. */
  onOptimisticMessage?: (message: WaMessage) => void;
  /** Chamado quando o servidor confirma o envio — troca a provisória pela real. */
  onMessageResolved?: (tempId: string, real: WaMessage) => void;
  /** Chamado quando o envio falha — marca a provisória como falha (com retry). */
  onMessageFailed?: (tempId: string) => void;
}) {
  const { send } = useWhatsApp();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  /** Trava imediata contra envio em dobro: o estado `sending` só vale no
   *  render seguinte, então dois Enter em sequência passavam pelos dois. */
  const sendingRef = useRef(false);
  const [recording, setRecording] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pausedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastComposingAtRef = useRef(0);

  // Ao trocar de conversa, cancela o timer pendente da conversa anterior.
  useEffect(() => {
    return () => {
      if (pausedTimerRef.current) clearTimeout(pausedTimerRef.current);
    };
  }, [account, jid]);

  const onTyping = (value: string) => {
    if (!value.trim()) return;
    const now = Date.now();
    if (now - lastComposingAtRef.current > COMPOSING_THROTTLE_MS) {
      lastComposingAtRef.current = now;
      void sendPresence(account, jid, "composing");
    }
    if (pausedTimerRef.current) clearTimeout(pausedTimerRef.current);
    pausedTimerRef.current = setTimeout(() => {
      void sendPresence(account, jid, "paused");
    }, PAUSED_AFTER_MS);
  };

  const insertQuickReply = (value: string) => {
    setText((prev) => (prev.trim() ? `${prev} ${value}` : value));
    textareaRef.current?.focus();
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    const pos = start + emoji.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const submit = async () => {
    const value = text.trim();
    if (!value || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setText("");
    if (pausedTimerRef.current) clearTimeout(pausedTimerRef.current);
    void sendPresence(account, jid, "paused");
    // A bolha e o envio usam o MESMO id: é por ele que a bolha provisória é
    // trocada pela real (antes eram dois ids, e a provisória ficava na tela
    // ao lado da real) e é ele que impede o gateway de mandar duas vezes.
    const optimistic = createOptimisticTextMessage({
      chatId: jid,
      text: value,
      quotedId: replyTo?.id,
    });
    onOptimisticMessage?.(optimistic);
    try {
      const real = await send(account, jid, value, replyTo?.id, optimistic.id);
      onMessageResolved?.(optimistic.id, real);
      onCancelReply?.();
    } catch {
      // A bolha fica vermelha com "tentar de novo" (mesmo id, sem duplicar);
      // devolver o texto à caixa abria um segundo caminho de reenvio.
      onMessageFailed?.(optimistic.id);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const onFile = async (file: File) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const caption = text.trim();
    setText("");
    const optimistic = createOptimisticMediaMessage({
      chatId: jid,
      mimetype: file.type,
      fileName: file.name,
      caption: caption || undefined,
      quotedId: replyTo?.id,
    });
    const tempId = optimistic.id;
    onOptimisticMessage?.(optimistic);
    try {
      const real = await sendMedia(
        account,
        jid,
        file,
        caption || undefined,
        replyTo?.id,
      );
      onMessageResolved?.(tempId, real);
      onCancelReply?.();
    } catch {
      setText(caption);
      onMessageFailed?.(tempId);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    accept: ACCEPTED_MEDIA,
    multiple: false,
    noClick: true,
    noKeyboard: true,
    disabled: sending,
    onDropAccepted: ([file]) => {
      if (file) void onFile(file);
    },
    onDropRejected: () => {
      toast.error("Formato de arquivo não aceito neste atendimento.");
    },
  });

  const sendVoiceNote = async (blob: Blob) => {
    const optimistic = createOptimisticMediaMessage({
      chatId: jid,
      mimetype: blob.type || "audio/ogg",
      quotedId: replyTo?.id,
    });
    const tempId = optimistic.id;
    onOptimisticMessage?.(optimistic);
    try {
      const real = await sendVoice(account, jid, blob, replyTo?.id);
      onMessageResolved?.(tempId, real);
      onCancelReply?.();
    } catch (err) {
      onMessageFailed?.(tempId);
      throw err;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const hasText = Boolean(text.trim());

  return (
    <div className="border-t border-white/10 bg-navy-950/30 pb-[env(safe-area-inset-bottom)]">
      {replyTo && (
        <div className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5">
          <div
            className={cn(
              "min-w-0 flex-1 rounded-lg border-l-4 bg-white/5 px-2 py-1 text-xs",
              replyTo.fromMe ? "border-emerald-400/60" : "border-sky-400/60",
            )}
          >
            <p className="font-medium text-emerald-300">
              {replyTo.fromMe ? "Você" : "Respondendo"}
            </p>
            <p className="truncate text-navy-100/60">
              {replyTo.deleted
                ? "Mensagem apagada"
                : replyTo.text || "Mídia/anexo"}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Cancelar resposta"
            className="shrink-0 rounded-lg p-1 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div
        {...getRootProps({
          className: "relative flex items-end gap-2 p-2",
        })}
      >
        {isDragActive && (
          <div className="pointer-events-none absolute inset-1 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-emerald-400 bg-navy-900/95 text-sm font-medium text-emerald-200">
            Solte o arquivo para enviar
          </div>
        )}
        {!recording && (
          <>
            <EmojiPicker onPick={insertEmoji} />
            <QuickReplyPicker account={account} onPick={insertQuickReply} />

            <input {...getInputProps({ "aria-label": "Selecionar anexo" })} />
            <button
              type="button"
              onClick={open}
              disabled={sending}
              title="Anexar arquivo"
              aria-label="Anexar arquivo"
              className="shrink-0 rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-40"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                onTyping(e.target.value);
              }}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder="Mensagem"
              className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none"
            />
          </>
        )}

        {hasText && !recording ? (
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!hasText || sending}
            aria-label="Enviar mensagem"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition-colors hover:bg-emerald-500 disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <SendHorizontal className="h-5 w-5" />
            )}
          </button>
        ) : (
          <VoiceRecorder
            onSend={sendVoiceNote}
            onRecordingChange={setRecording}
          />
        )}
      </div>
    </div>
  );
}
