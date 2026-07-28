"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { isTransitionalStatus, sessionErrorMessage } from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";
import { WhatsAppTabs } from "./WhatsAppTabs";
import { ChatList } from "./ChatList";
import { Conversation } from "./Conversation";
import { NewChat } from "./NewChat";
import { InboxDetailsPanel } from "./InboxDetailsPanel";
import { AtendimentoStats } from "./AtendimentoStats";

/**
 * Página "Atendimento" — inbox de WhatsApp em tela cheia (substitui o antigo
 * widget flutuante). Lista + conversa sempre lado a lado a partir de lg;
 * detalhes do contato/atendimento viram uma 3ª coluna fixa a partir de xl,
 * ou um drawer abaixo disso.
 */
export function AtendimentoView() {
  const { setViewing, activeAccountId, statusOf } = useWhatsApp();
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Marca a aba como "em vista" para suprimir notificações do sistema
  // enquanto o usuário está com o atendimento aberto nesta tela.
  useEffect(() => {
    setViewing(true);
    return () => setViewing(false);
  }, [setViewing]);

  const status = activeAccountId ? statusOf(activeAccountId) : "unknown";
  const connected = status === "connected";

  return (
    <div className="flex h-[calc(100dvh-3.25rem)] flex-col p-4 sm:p-6 lg:h-screen lg:p-8">
      <div className="mb-4 flex items-center gap-3 sm:mb-6">
        <FaWhatsapp className="h-6 w-6 text-emerald-400" />
        <h1 className="text-2xl font-bold text-white">Atendimento</h1>
      </div>

      <AtendimentoStats account={activeAccountId} />

      <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-navy-900/60 sm:mt-6">
        <WhatsAppTabs />
        <div className="flex min-h-0 flex-1">
          {!activeAccountId ? (
            <Empty text="Nenhuma conta de WhatsApp disponível para o seu acesso." />
          ) : !connected ? (
            <NotConnected account={activeAccountId} />
          ) : (
            <Body
              account={activeAccountId}
              detailsOpen={detailsOpen}
              onToggleDetails={() => setDetailsOpen((v) => !v)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Body({
  account,
  detailsOpen,
  onToggleDetails,
}: {
  account: SpaceId;
  detailsOpen: boolean;
  onToggleDetails: () => void;
}) {
  const { activeJid, newChat } = useWhatsApp();
  // Abaixo de lg, é master-detail: mostra a lista OU a conversa/nova conversa.
  const showList = !activeJid && !newChat;

  return (
    <>
      <div
        className={cn(
          "shrink-0 border-r border-white/10 lg:block lg:w-[320px] xl:w-[360px]",
          showList ? "block w-full" : "hidden",
        )}
      >
        <ChatList account={account} />
      </div>

      <div
        className={cn("min-w-0 flex-1 lg:block", showList ? "hidden" : "block")}
      >
        {newChat ? (
          <NewChat account={account} showBack />
        ) : activeJid ? (
          <Conversation
            account={account}
            jid={activeJid}
            showBack
            onToggleDetails={onToggleDetails}
          />
        ) : (
          <Empty text="Selecione uma conversa para começar." icon />
        )}
      </div>

      {activeJid && (
        <div className="hidden shrink-0 border-l border-white/10 xl:block xl:w-[320px]">
          <InboxDetailsPanel account={account} jid={activeJid} />
        </div>
      )}

      {activeJid && detailsOpen && (
        <div className="fixed inset-0 z-40 xl:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={onToggleDetails}
            aria-hidden="true"
          />
          <div className="absolute right-0 top-0 h-full w-full max-w-sm border-l border-white/10 bg-navy-900 shadow-2xl">
            <InboxDetailsPanel
              account={account}
              jid={activeJid}
              onClose={onToggleDetails}
            />
          </div>
        </div>
      )}
    </>
  );
}

function Empty({ text, icon }: { text: string; icon?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      {icon && <MessageSquare className="h-10 w-10 text-navy-100/20" />}
      <p className="max-w-[16rem] text-sm text-navy-100/50">{text}</p>
    </div>
  );
}

/** Conta não conectada: a conexão/QR mora nas Configurações (admin). */
function NotConnected({ account }: { account: SpaceId }) {
  const { isAdmin, labelOf, statusOf, errorOf } = useWhatsApp();
  const status = statusOf(account);
  const pending = isTransitionalStatus(status);
  const sessionError = status === "error" ? errorOf(account) : undefined;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
        <FaWhatsapp className="h-8 w-8" />
      </div>
      <p className="text-sm font-medium text-white">
        {labelOf(account)} não está conectado
      </p>
      <p className="max-w-[16rem] text-xs leading-relaxed text-navy-100/50">
        {sessionError
          ? sessionErrorMessage(sessionError)
          : pending
            ? "Conexão em andamento — finalize a leitura do QR em Configurações."
            : isAdmin
              ? "Conecte este número em Configurações → Integrações."
              : "Peça a um administrador para conectar este número."}
      </p>
      {isAdmin && (
        <Link
          href="/dashboard/configuracoes"
          className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15"
        >
          Abrir Configurações
        </Link>
      )}
    </div>
  );
}
