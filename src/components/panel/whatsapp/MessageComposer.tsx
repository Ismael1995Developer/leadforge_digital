"use client";

import { useRef, useState } from "react";
import { Loader2, Paperclip, SendHorizontal } from "lucide-react";
import type { SpaceId } from "@/lib/spaces/config";
import { sendMedia } from "@/lib/whatsapp/client";
import { useWhatsApp } from "./WhatsAppProvider";
import { QuickReplyPicker } from "./QuickReplyPicker";

/** Compositor: texto (Enter envia), atalhos e anexo de arquivo. */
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
  const fileRef = useRef<HTMLInputElement | null>(null);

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
      setText(value);
    } finally {
      setSending(false);
    }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite reenviar o mesmo arquivo depois
    if (!file || sending) return;
    setSending(true);
    const caption = text.trim();
    setText("");
    try {
      await sendMedia(account, jid, file, caption || undefined);
    } catch {
      setText(caption);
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

      <input
        ref={fileRef}
        type="file"
        onChange={onFile}
        className="hidden"
        accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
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
