"use client";

/**
 * Conversa com a LeadForge (Feature-021.7). Atualiza por polling; a equipe
 * responde pelo painel dela. O servidor decide a conversa pela organização da
 * sessão.
 */

import { useCallback } from "react";

import { ChatBox } from "@/components/ui/ChatBox";
import type { ChatPageDTO } from "@backend/lib/saas-chat/status";
import { flowFetch, jsonInit } from "./api";

export function FlowChat() {
  const load = useCallback(async (after?: string) => {
    const r = await flowFetch<ChatPageDTO>(
      `/api/flow/chat${after ? `?after=${encodeURIComponent(after)}` : ""}`,
    );
    return r.ok ? r.data.messages : null;
  }, []);

  const send = useCallback(async (text: string, key: string) => {
    const r = await flowFetch(
      "/api/flow/chat",
      jsonInit("POST", { text, key }),
    );
    return r.ok;
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Conversar com a LeadForge</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Tire dúvidas e peça ajuda. A resposta aparece aqui mesmo.
        </p>
      </div>
      <ChatBox
        load={load}
        send={send}
        mine="CLIENT"
        emptyHint="Nenhuma mensagem ainda. Escreva a primeira."
      />
    </div>
  );
}
