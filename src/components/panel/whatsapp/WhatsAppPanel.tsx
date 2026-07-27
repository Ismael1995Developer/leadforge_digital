"use client";

import { Maximize2, Minimize2, MessageSquare, X } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { useWhatsApp } from "./WhatsAppProvider";
import { WhatsAppTabs } from "./WhatsAppTabs";
import Link from "next/link";
import { ChatList } from "./ChatList";
import { Conversation } from "./Conversation";
import { NewChat } from "./NewChat";

/**
 * Casca do widget de WhatsApp. Normal: card ~400×620 no canto inferior direito.
 * Maximizado: cobre só a área de conteúdo — no desktop (lg+) começa após a
 * sidebar (`w-60` = 15rem), mantendo o menu e o sistema sempre visíveis.
 */
export function WhatsAppPanel() {
  const {
    setOpen,
    maximized,
    setMaximized,
    activeAccountId,
    statusOf,
    activeJid,
    newChat,
  } = useWhatsApp();

  const status = activeAccountId ? statusOf(activeAccountId) : "unknown";
  const connected = status === "connected";

  return (
    <div
      className={cn(
        "print-hide fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-navy-900/95 shadow-2xl backdrop-blur",
        maximized
          ? "inset-x-4 bottom-4 top-4 lg:left-[calc(15rem+1rem)]"
          : "bottom-4 right-4 h-[620px] max-h-[calc(100vh-2rem)] w-[400px] max-w-[calc(100vw-2rem)]",
      )}
    >
      <header className="flex items-center gap-2 border-b border-white/10 bg-whatsapp-header px-3 py-2">
        <FaWhatsapp className="h-5 w-5 text-emerald-400" />
        <span className="text-sm font-semibold text-white">WhatsApp</span>
        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setMaximized(!maximized)}
            aria-label={maximized ? "Restaurar" : "Maximizar"}
            className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            {maximized ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      <WhatsAppTabs />

      <div className="flex min-h-0 flex-1">
        {!activeAccountId ? (
          <PanelEmpty text="Nenhuma conta de WhatsApp disponível para o seu acesso." />
        ) : !connected ? (
          <NotConnected account={activeAccountId} />
        ) : (
          <PanelBody
            account={activeAccountId}
            maximized={maximized}
            activeJid={activeJid}
            newChat={newChat}
          />
        )}
      </div>
    </div>
  );
}

function PanelBody({
  account,
  maximized,
  activeJid,
  newChat,
}: {
  account: SpaceId;
  maximized: boolean;
  activeJid: string | null;
  newChat: boolean;
}) {
  // Maximizado: lista + conversa lado a lado (estilo WhatsApp Web) só a
  // partir de lg — abaixo disso o painel maximizado ainda é estreito demais
  // pras duas colunas (some a sidebar, mas a largura é a mesma do modo
  // normal), então cai pro mesmo master-detail do modo normal.
  if (maximized) {
    const showList = !activeJid && !newChat;
    return (
      <>
        <div
          className={cn(
            "shrink-0 border-r border-white/10 lg:block lg:w-[320px]",
            showList ? "block w-full" : "hidden",
          )}
        >
          <ChatList account={account} />
        </div>
        <div
          className={cn(
            "min-w-0 flex-1 lg:block",
            showList ? "hidden" : "block",
          )}
        >
          {newChat ? (
            <NewChat account={account} showBack />
          ) : activeJid ? (
            <Conversation account={account} jid={activeJid} showBack />
          ) : (
            <PanelEmpty text="Selecione uma conversa para começar." icon />
          )}
        </div>
      </>
    );
  }

  // Normal (estreito): master-detail — lista OU nova conversa OU conversa.
  return (
    <div className="min-w-0 flex-1">
      {newChat ? (
        <NewChat account={account} showBack />
      ) : activeJid ? (
        <Conversation account={account} jid={activeJid} showBack />
      ) : (
        <ChatList account={account} />
      )}
    </div>
  );
}

function PanelEmpty({ text, icon }: { text: string; icon?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      {icon && <MessageSquare className="h-10 w-10 text-navy-100/20" />}
      <p className="max-w-[16rem] text-sm text-navy-100/50">{text}</p>
    </div>
  );
}

/** Conta não conectada: a conexão/QR mora nas Configurações (admin). */
function NotConnected({ account }: { account: SpaceId }) {
  const { isAdmin, setOpen, labelOf, statusOf } = useWhatsApp();
  const status = statusOf(account);
  const pending = status === "connecting" || status === "qr";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
        <FaWhatsapp className="h-8 w-8" />
      </div>
      <p className="text-sm font-medium text-white">
        {labelOf(account)} não está conectado
      </p>
      <p className="max-w-[16rem] text-xs leading-relaxed text-navy-100/50">
        {pending
          ? "Conexão em andamento — finalize a leitura do QR em Configurações."
          : isAdmin
            ? "Conecte este número em Configurações → Integrações."
            : "Peça a um administrador para conectar este número."}
      </p>
      {isAdmin && (
        <Link
          href="/dashboard/configuracoes"
          onClick={() => setOpen(false)}
          className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15"
        >
          Abrir Configurações
        </Link>
      )}
    </div>
  );
}
