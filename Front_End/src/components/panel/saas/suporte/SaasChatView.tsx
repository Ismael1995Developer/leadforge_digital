"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { ChatBox } from "@frontend/components/ui/ChatBox";
import type {
  AdminChatThreadDTO,
  ChatPageDTO,
} from "@backend/lib/saas-chat/status";

/**
 * Atendimento do chat dos clientes SaaS (Feature-021.7), na aba Suporte. A
 * lista atualiza por polling; abrir uma conversa zera as não lidas dela.
 */
export function SaasChatView() {
  const [threads, setThreads] = useState<AdminChatThreadDTO[] | null>(null);
  const [erro, setErro] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/chat");
      if (!res.ok) throw new Error("api");
      setThreads(((await res.json()) as { items: AdminChatThreadDTO[] }).items);
      setErro(false);
    } catch {
      setErro(true);
    }
  }, []);

  useEffect(() => {
    void carregar();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void carregar();
    }, 10_000);
    return () => clearInterval(t);
  }, [carregar]);

  const load = useCallback(
    async (after?: string) => {
      if (!aberta) return [];
      try {
        const res = await fetch(
          `/api/painel/saas/chat/${aberta}${after ? `?after=${encodeURIComponent(after)}` : ""}`,
        );
        if (!res.ok) return null;
        return ((await res.json()) as ChatPageDTO).messages;
      } catch {
        return null;
      }
    },
    [aberta],
  );

  const send = useCallback(
    async (text: string, key: string) => {
      if (!aberta) return false;
      try {
        const res = await fetch(`/api/painel/saas/chat/${aberta}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, key }),
        });
        if (res.ok) void carregar();
        return res.ok;
      } catch {
        return false;
      }
    },
    [aberta, carregar],
  );

  return (
    <section aria-labelledby="chat-titulo" className="space-y-3">
      <h2 id="chat-titulo" className="text-lg font-semibold">
        Conversas com clientes
      </h2>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          Não foi possível carregar as conversas.
        </p>
      )}
      {threads === null && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {threads && threads.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma conversa iniciada pelos clientes ainda.
        </p>
      )}
      {threads && threads.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <ul className="max-h-[28rem] divide-y divide-white/10 overflow-y-auto rounded-lg border border-white/10">
            {threads.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  aria-current={aberta === t.id}
                  onClick={() => setAberta(t.id)}
                  className={`w-full px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                    aberta === t.id ? "bg-white/10" : "hover:bg-white/5"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {t.organizationName}
                    </span>
                    {t.unread > 0 && (
                      <Badge variant="warning" size="sm">
                        {t.unread}
                      </Badge>
                    )}
                  </span>
                  <span className="block truncate text-xs text-navy-100/60">
                    {t.preview}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {aberta ? (
            <ChatBox
              load={load}
              send={send}
              mine="STAFF"
              resetKey={aberta}
              emptyHint="Sem mensagens."
            />
          ) : (
            <p className="text-sm text-navy-100/70">
              Escolha uma conversa para responder.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
