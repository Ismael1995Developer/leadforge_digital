"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { isTransitionalStatus, sessionErrorMessage } from "@/lib/whatsapp/ui";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/Drawer";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/Resizable";
import { useWhatsApp } from "./WhatsAppProvider";
import { WhatsAppTabs } from "./WhatsAppTabs";
import { ChatList } from "./ChatList";
import { Conversation } from "./Conversation";
import { NewChat } from "./NewChat";
import { InboxDetailsPanel } from "./InboxDetailsPanel";
import { AtendimentoStats } from "./AtendimentoStats";

export function AtendimentoView() {
  const { setViewing, activeAccountId, statusOf } = useWhatsApp();
  const [detailsOpen, setDetailsOpen] = useState(false);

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
              onDetailsOpenChange={setDetailsOpen}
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
  onDetailsOpenChange,
}: {
  account: SpaceId;
  detailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
}) {
  const { activeJid, newChat } = useWhatsApp();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const hasDetailsColumn = useMediaQuery("(min-width: 1280px)");
  const showList = !activeJid && !newChat;
  const toggleDetails = () => onDetailsOpenChange(!detailsOpen);

  if (isDesktop) {
    return (
      <ResizablePanelGroup
        id="atendimento-layout"
        orientation="horizontal"
        className="min-h-0 flex-1"
      >
        <ResizablePanel
          id="conversas"
          defaultSize="28%"
          minSize="280px"
          maxSize="440px"
        >
          <div className="h-full border-r border-white/10">
            <ChatList account={account} />
          </div>
        </ResizablePanel>
        <ResizableHandle withHandle className="bg-white/10" />
        <ResizablePanel id="mensagens" defaultSize="48%" minSize="420px">
          <div className="h-full min-w-0">
            {newChat ? (
              <NewChat account={account} showBack />
            ) : activeJid ? (
              <Conversation
                account={account}
                jid={activeJid}
                showBack
                onToggleDetails={toggleDetails}
              />
            ) : (
              <Empty text="Selecione uma conversa para começar." icon />
            )}
          </div>
        </ResizablePanel>
        {activeJid && hasDetailsColumn && (
          <>
            <ResizableHandle withHandle className="bg-white/10" />
            <ResizablePanel
              id="detalhes"
              defaultSize="24%"
              minSize="280px"
              maxSize="420px"
            >
              <div className="h-full border-l border-white/10">
                <InboxDetailsPanel account={account} jid={activeJid} />
              </div>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
    );
  }

  return (
    <>
      <div className={cn(showList ? "block w-full" : "hidden")}>
        <ChatList account={account} />
      </div>

      <div className={cn("min-w-0 flex-1", showList ? "hidden" : "block")}>
        {newChat ? (
          <NewChat account={account} showBack />
        ) : activeJid ? (
          <Conversation
            account={account}
            jid={activeJid}
            showBack
            onToggleDetails={toggleDetails}
          />
        ) : (
          <Empty text="Selecione uma conversa para começar." icon />
        )}
      </div>

      <Drawer
        open={Boolean(activeJid && detailsOpen)}
        onOpenChange={onDetailsOpenChange}
      >
        <DrawerContent className="h-[88dvh] bg-navy-900 text-white">
          <DrawerTitle className="sr-only">Detalhes do atendimento</DrawerTitle>
          <DrawerDescription className="sr-only">
            Dados do contato e do atendimento selecionado.
          </DrawerDescription>
          {activeJid && (
            <div className="min-h-0 flex-1 overflow-hidden">
              <InboxDetailsPanel
                account={account}
                jid={activeJid}
                onClose={() => onDetailsOpenChange(false)}
              />
            </div>
          )}
        </DrawerContent>
      </Drawer>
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
