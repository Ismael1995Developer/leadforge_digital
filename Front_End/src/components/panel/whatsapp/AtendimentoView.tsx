"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDefaultLayout, type LayoutStorage } from "react-resizable-panels";
import { AlertCircle, MessageSquare, RefreshCcw } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  isTransitionalStatus,
  sessionErrorMessage,
} from "@backend/lib/whatsapp/ui";
import { useMediaQuery } from "@frontend/hooks/useMediaQuery";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@frontend/components/ui/Drawer";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@frontend/components/ui/Resizable";
import { fetchTelegramAttendance } from "@backend/lib/telegram/account/client";
import { TelegramInbox } from "@frontend/components/panel/telegram/TelegramInbox";
import { useWhatsApp } from "./WhatsAppProvider";
import { ChannelSelector } from "./ChannelSelector";
import { ChatList } from "./ChatList";
import { Conversation } from "./Conversation";
import { NewChat } from "./NewChat";
import { InboxDetailsPanel } from "./InboxDetailsPanel";
import { ConnectionBanner } from "./ConnectionBanner";

export function AtendimentoView() {
  const {
    setViewing,
    activeAccountId,
    statusOf,
    accountsError,
    retryAccounts,
    openChat,
    chatsOf,
    archivedChatsOf,
  } = useWhatsApp();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [channel, setChannel] = useState<"whatsapp" | "telegram">("whatsapp");
  const [telegramConnected, setTelegramConnected] = useState(false);
  const searchParams = useSearchParams();

  useEffect(() => {
    setViewing(true);
    return () => setViewing(false);
  }, [setViewing]);

  useEffect(() => {
    setChannel("whatsapp");
  }, [activeAccountId]);

  useEffect(() => {
    if (!activeAccountId) return;
    let cancel = false;
    const tick = () => {
      fetchTelegramAttendance(activeAccountId)
        .then((result) => {
          if (!cancel) setTelegramConnected(result.connected);
        })
        .catch(() => {
          if (!cancel) setTelegramConnected(false);
        });
    };
    tick();
    const timer = setInterval(tick, 15_000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
  }, [activeAccountId]);

  const status = activeAccountId ? statusOf(activeAccountId) : "unknown";
  const connected = status === "connected";

  // Deep-link "Abrir conversa" vindo do botão de WhatsApp do CRM
  // (?jid=5511...@s.whatsapp.net) — abre a conversa assim que a conta ativa
  // (SEMPRE o Space ativo global, nunca mais escolhível aqui) conectar e a
  // lista de conversas já tiver carregado. Isolamento por Space: só abre se o
  // jid REALMENTE pertence à conta ativa — um link vindo de outro espaço
  // (Space diferente do ativo no momento) nunca abre a conversa de lá; o
  // usuário só vê "conversa não encontrada" (a mesma proteção existe no
  // backend — ver ensureInboxConversation em lib/whatsapp/inbox/repository.ts).
  //
  // `belongsToActiveAccount` é recalculado a cada render (barato — só
  // `.some()` na lista já em memória) em vez de lido só uma vez dentro do
  // efeito: a lista de chats carrega de forma assíncrona, então o efeito
  // precisa reagir de novo quando ela terminar de chegar, não só na 1ª
  // passagem (que ainda vê a lista vazia). Não limpa a URL: reabrir a página
  // com o mesmo link continua tentando.
  const jid = searchParams.get("jid");
  const belongsToActiveAccount = Boolean(
    jid &&
      activeAccountId &&
      (chatsOf(activeAccountId).some((c) => c.id === jid) ||
        archivedChatsOf(activeAccountId).some((c) => c.id === jid)),
  );
  useEffect(() => {
    if (jid && connected && belongsToActiveAccount) openChat(jid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jid, connected, belongsToActiveAccount]);

  return (
    // `h-full` (não um calc de viewport arbitrário): o `<main>` do PanelShell
    // já entrega exatamente a altura disponível abaixo do header — recalcular
    // aqui duplicaria a mesma conta e diverge se o header mudar de altura
    // (mesmo padrão de TarefasBoard.tsx).
    <div className="flex h-full min-h-0 flex-col p-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-navy-900/60">
        <ChannelSelector
          active={channel}
          telegramEnabled={telegramConnected || channel === "telegram"}
          onChange={setChannel}
        />
        {channel === "whatsapp" && activeAccountId && connected && (
          <ConnectionBanner account={activeAccountId} />
        )}
        <div className="flex min-h-0 flex-1">
          {channel === "telegram" && activeAccountId ? (
            <TelegramInbox
              account={activeAccountId}
              connected={telegramConnected}
            />
          ) : !activeAccountId ? (
            accountsError ? (
              <ErrorState
                text="Não foi possível carregar as contas de WhatsApp."
                onRetry={retryAccounts}
              />
            ) : (
              <Empty text="Nenhuma conta de WhatsApp disponível para o seu acesso." />
            )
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

/** Wrapper SSR-seguro sobre localStorage — a página é renderizada uma vez no
 *  servidor (sem `window`) antes de hidratar no browser. */
const layoutStorage: LayoutStorage = {
  getItem: (key) =>
    typeof window === "undefined" ? null : window.localStorage.getItem(key),
  setItem: (key, value) => {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  },
};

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
  // Entre 1024px e 1279px a coluna fixa de detalhes não existe (só a partir
  // de 1280px) — o drawer cobre essa faixa também, não só o mobile.
  const showDetailsDrawer = !hasDetailsColumn;

  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "atendimento-layout",
    panelIds: [
      "conversas",
      "mensagens",
      ...(activeJid && hasDetailsColumn ? ["detalhes"] : []),
    ],
    storage: layoutStorage,
  });

  if (isDesktop) {
    return (
      <>
        <ResizablePanelGroup
          id="atendimento-layout"
          orientation="horizontal"
          className="min-h-0 flex-1"
          defaultLayout={defaultLayout}
          onLayoutChanged={onLayoutChanged}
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
        {showDetailsDrawer && (
          <DetailsDrawer
            account={account}
            jid={activeJid}
            open={detailsOpen}
            onOpenChange={onDetailsOpenChange}
          />
        )}
      </>
    );
  }

  return (
    <>
      {/* `overflow-hidden` garante que o painel fora de tela nunca produza
          scroll horizontal durante a transição. */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            "absolute inset-0 transition-transform duration-200 ease-out motion-reduce:transition-none",
            showList ? "translate-x-0" : "-translate-x-full",
          )}
          aria-hidden={!showList}
          inert={!showList || undefined}
        >
          <ChatList account={account} />
        </div>

        <div
          className={cn(
            "absolute inset-0 transition-transform duration-200 ease-out motion-reduce:transition-none",
            showList ? "translate-x-full" : "translate-x-0",
          )}
          aria-hidden={showList}
          inert={showList || undefined}
        >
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
      </div>

      {showDetailsDrawer && (
        <DetailsDrawer
          account={account}
          jid={activeJid}
          open={detailsOpen}
          onOpenChange={onDetailsOpenChange}
        />
      )}
    </>
  );
}

function DetailsDrawer({
  account,
  jid,
  open,
  onOpenChange,
}: {
  account: SpaceId;
  jid: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Drawer open={Boolean(jid && open)} onOpenChange={onOpenChange}>
      <DrawerContent className="h-[88dvh] bg-navy-900 text-white">
        <DrawerTitle className="sr-only">Detalhes do atendimento</DrawerTitle>
        <DrawerDescription className="sr-only">
          Dados do contato e do atendimento selecionado.
        </DrawerDescription>
        {jid && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <InboxDetailsPanel
              account={account}
              jid={jid}
              onClose={() => onOpenChange(false)}
            />
          </div>
        )}
      </DrawerContent>
    </Drawer>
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

function ErrorState({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <AlertCircle className="h-10 w-10 text-red-400/60" />
      <p className="max-w-[16rem] text-sm text-navy-100/50">{text}</p>
      <button
        type="button"
        onClick={onRetry}
        className="flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15"
      >
        <RefreshCcw className="h-3.5 w-3.5" />
        Tentar novamente
      </button>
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
