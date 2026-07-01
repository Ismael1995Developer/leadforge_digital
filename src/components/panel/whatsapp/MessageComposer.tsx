"use client";

import { useRef, useState } from "react";
import { Loader2, Paperclip, SendHorizontal } from "lucide-react";
import type { SpaceId } from "@/lib/spaces/config";
import { useWhatsApp } from "./WhatsAppProvider";
import { QuickReplyPicker } from "./QuickReplyPicker";

/** Compositor de texto. Enter envia; Shift+Enter quebra linha. */
export function MessageComposer({
  account,
  jid,
}: {
  account: SpaceId;
  jid: string;
}) {
  const { send } = useWhatsApp();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const insertQuickReply = (value: string) => {
    setText((prev) => (prev.trim() ? `${prev} ${value}` : value));
    textareaRef.current?.focus();
  };

  const submit = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setText("");
    try {
      await send(account, jid, value);
    } catch {
      setText(value); // restaura o texto se o envio falhar
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="flex items-end gap-2 border-t border-white/10 bg-navy-950/30 p-2">
      <QuickReplyPicker account={account} onPick={insertQuickReply} />
      <button
        type="button"
        disabled
        title="Anexos chegam na próxima fase"
        aria-label="Anexar (em breve)"
        className="shrink-0 rounded-lg p-2 text-navy-100/25"
      >
        <Paperclip className="h-5 w-5" />
      </button>
      <textarea
        ref={textareaRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        placeholder="Mensagem"
        className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none"
      />
      <button
        type="button"
        onClick={() => void submit()}
        disabled={!text.trim() || sending}
        aria-label="Enviar mensagem"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition-colors hover:bg-emerald-500 disabled:opacity-40"
      >
        {sending ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <SendHorizontal className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}
