"use client";

/**
 * Caixa de conversa por polling (Feature-021.7), compartilhada pelo /flow
 * (cliente) e pela aba Suporte da Gestão SaaS (equipe). Quem usa passa como
 * carregar e enviar; aqui só há a lista, o campo e o relógio. A aba escondida
 * não consulta. Texto sempre como texto.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import type { ChatMessageDTO } from "@backend/lib/saas-chat/status";
import { CHAT_POLL_MS } from "@backend/lib/saas-chat/status";

export interface ChatBoxProps {
  /** Novas mensagens desde `after` (ISO). Lança ou devolve `null` em falha. */
  load: (after?: string) => Promise<ChatMessageDTO[] | null>;
  /** Envia; `key` evita duplicar no duplo clique. `false` = falhou. */
  send: (text: string, key: string) => Promise<boolean>;
  /** Quem é "eu": o cliente vê as suas à direita; a equipe, as dela. */
  mine: "CLIENT" | "STAFF";
  emptyHint: string;
  /** Muda a conversa aberta (equipe): reinicia a lista. */
  resetKey?: string;
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ChatBox({
  load,
  send,
  mine,
  emptyHint,
  resetKey,
}: ChatBoxProps) {
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const key = useRef(newKey());
  const last = useRef<string | undefined>(undefined);
  const end = useRef<HTMLDivElement | null>(null);

  const merge = useCallback((incoming: ChatMessageDTO[]) => {
    if (incoming.length === 0) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const fresh = incoming.filter((m) => !seen.has(m.id));
      return fresh.length ? [...prev, ...fresh] : prev;
    });
    last.current = incoming[incoming.length - 1].createdAt;
  }, []);

  const poll = useCallback(async () => {
    const result = await load(last.current);
    if (result === null) {
      setState((s) => (s === "loading" ? "error" : s));
      return;
    }
    merge(result);
    setState("ready");
  }, [load, merge]);

  useEffect(() => {
    setMessages([]);
    last.current = undefined;
    setState("loading");
    void poll();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, CHAT_POLL_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, poll]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setSendError(false);
    const ok = await send(value, key.current);
    setSending(false);
    if (!ok) {
      // Mantém o texto e a MESMA chave: reenviar não duplica.
      setSendError(true);
      return;
    }
    key.current = newKey();
    setText("");
    await poll();
  };

  return (
    <div className="flex h-[28rem] flex-col rounded-lg border border-border">
      <div
        className="flex-1 space-y-2 overflow-y-auto p-3"
        role="log"
        aria-live="polite"
        aria-label="Mensagens"
      >
        {state === "loading" && <p className="text-sm">Carregando…</p>}
        {state === "error" && (
          <p role="alert" className="text-sm text-destructive">
            Não foi possível carregar a conversa. Tentando de novo…
          </p>
        )}
        {state === "ready" && messages.length === 0 && (
          <p className="text-sm text-muted-foreground">{emptyHint}</p>
        )}
        {messages.map((m) => {
          const eu = m.direction === mine;
          return (
            <div
              key={m.id}
              className={`flex ${eu ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                  eu ? "bg-orange-500 text-navy-950" : "bg-muted"
                }`}
              >
                {!eu && m.authorName && (
                  <p className="mb-0.5 text-xs font-medium">{m.authorName}</p>
                )}
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                <p className="mt-1 text-[10px] opacity-70">
                  {new Date(m.createdAt).toLocaleString("pt-BR", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="space-y-2 border-t border-border p-3">
        {sendError && (
          <p role="alert" className="text-sm text-destructive">
            Não foi possível enviar. Tente de novo.
          </p>
        )}
        <div className="flex gap-2">
          <label htmlFor="chat-texto" className="sr-only">
            Mensagem
          </label>
          <textarea
            id="chat-texto"
            value={text}
            rows={2}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm"
          />
          <Button type="submit" size="sm" disabled={sending || !text.trim()}>
            Enviar
          </Button>
        </div>
      </form>
    </div>
  );
}
