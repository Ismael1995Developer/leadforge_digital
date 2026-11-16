"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/utils/utils";
import {
  createSeenTracker,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
  type BrowserNotificationPermission,
  type SeenTracker,
} from "@backend/lib/notificacoes/browserNotifications";
import { navigateTo } from "@backend/lib/notificacoes/navigation";
import { isSpaceId } from "@backend/lib/spaces/config";
import { setTabSpace } from "@backend/lib/spaces/tab-space";
import { NotificationPreferencesDialog } from "./NotificationPreferencesDialog";
import { saasNotificationHref, severityDotClass } from "./saasNotification";

interface NotificationItem {
  id: string;
  space?: string;
  type: string;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
  /** Feature-035: avisos do SaaS trazem `severity` e `href` (por destinatário). */
  metadata?: unknown;
}

/** Fallback de polling (mesmo padrão de `WhatsAppProvider`) — o sino não tem
 *  push/SSE nesta fase, só atualiza o contador periodicamente. A mesma
 *  varredura também alimenta a detecção de notificação nativa do navegador
 *  (Fase 12) — não existe um segundo timer separado pra isso. */
const UNREAD_POLL_MS = 30_000;

const ACTIVITY_MISSING_TYPE = "task.activity_missing";
/** Destino fixo pro clique da notificação nativa de ausência — nunca
 *  construído a partir de metadata/entityId (Regra 5 do briefing da Fase 12). */
const MEU_DIA_HREF = "/dashboard/meu-dia";

/** Toda notificação de chamado começa assim (ver `lib/tickets/notifications`). */
const TICKET_TYPE_PREFIX = "ticket.";
/** Quanto o aviso na tela fica visível sozinho. */
const TOAST_MS = 10_000;
/** Nunca uma pilha que cobre a tela: os mais antigos saem primeiro. */
const MAX_TOASTS = 3;

/** É uma notificação de OS, com destino conhecido? */
function isTicketNotification(n: NotificationItem): boolean {
  return (
    n.type.startsWith(TICKET_TYPE_PREFIX) &&
    n.entityType === "ticket" &&
    typeof n.entityId === "string" &&
    n.entityId.length > 0
  );
}

/**
 * Destino do clique: SEMPRE a rota fixa de chamados, com o id codificado.
 * Nunca uma URL vinda do backend — o `entityId` é só um valor de query.
 */
function ticketHref(n: NotificationItem): string {
  return `/dashboard/tickets?ticketId=${encodeURIComponent(n.entityId ?? "")}`;
}

function markReadFireAndForget(id: string): void {
  fetch(`/api/painel/notificacoes/${id}/ler`, { method: "POST" }).catch(
    () => undefined,
  );
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Sino de notificações do painel (Fase 11) — contador de não lidas + últimas
 * notificações num dropdown simples, no MESMO padrão de dropdown já usado por
 * `SpaceSwitcher` (ref + listener de clique fora). Deliberadamente NÃO é uma
 * central completa (sem filtro, sem busca, sem histórico paginado na UI) —
 * o briefing pede só o essencial nesta fase.
 */
export function NotificationBell({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  // SSR/1º render do cliente sempre "unsupported" (mesmo truque de
  // ThemeToggle.tsx: `window`/`Notification` não existem no servidor — ler o
  // estado real síncrono no useState causaria mismatch de hidratação). O
  // valor de verdade só chega depois, via useEffect client-only abaixo.
  const [browserPermission, setBrowserPermission] =
    useState<BrowserNotificationPermission>("unsupported");
  // Aviso na tela (dentro da aplicação). Independe da permissão do navegador
  // e nunca a solicita — só existe enquanto a aplicação está aberta.
  const [toasts, setToasts] = useState<NotificationItem[]>([]);
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const ref = useRef<HTMLDivElement>(null);
  const trackerRef = useRef<SeenTracker | null>(null);
  // true até o 1º poll terminar — evita "explodir" popup de toda notificação
  // não lida já existente ao abrir/recarregar o LeadForge (Regra 3: baseline).
  const firstPollRef = useRef(true);

  useEffect(() => {
    setBrowserPermission(getBrowserNotificationPermission());
    trackerRef.current = createSeenTracker();
    return () => {
      trackerRef.current?.destroy();
      trackerRef.current = null;
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (n: NotificationItem) => {
      setToasts((prev) => {
        if (prev.some((t) => t.id === n.id)) return prev;
        const next = [...prev, n];
        // Corta os mais antigos, e cancela o timer deles.
        while (next.length > MAX_TOASTS) {
          const out = next.shift();
          if (out) {
            const timer = toastTimers.current.get(out.id);
            if (timer) clearTimeout(timer);
            toastTimers.current.delete(out.id);
          }
        }
        return next;
      });
      toastTimers.current.set(
        n.id,
        setTimeout(() => dismissToast(n.id), TOAST_MS),
      );
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const activateBrowserNotifications = useCallback(() => {
    // Só roda a partir do clique do usuário neste botão — nunca automático.
    requestBrowserNotificationPermission().then(setBrowserPermission);
  }, []);

  const handleNotificationClick = useCallback((n: NotificationItem) => {
    markReadFireAndForget(n.id);
    try {
      window.focus();
      if (n.type === ACTIVITY_MISSING_TYPE) {
        window.location.assign(MEU_DIA_HREF);
      }
    } catch {
      // Navegação/foco falhou (ambiente restrito) — não é crítico, o clique
      // já marcou como lida; o usuário ainda pode abrir o LeadForge manualmente.
    }
  }, []);

  /**
   * Abre a OS de uma notificação de chamado. Troca o espaço ativo ANTES de
   * navegar: a página de chamados só abre o que pertence ao espaço ativo, e
   * a notificação pode ser de outro espaço que o usuário também acessa. A
   * troca é validada no servidor (`setActiveSpace` só aceita espaço permitido).
   */
  const openTicket = useCallback(
    async (n: NotificationItem) => {
      markReadFireAndForget(n.id);
      dismissToast(n.id);
      try {
        if (n.space) {
          // Import dinâmico: a server action só é carregada quando alguém
          // de fato clica, e o resto do sino não depende dela.
          const { setActiveSpace } = await import(
            "@backend/lib/spaces/actions"
          );
          await setActiveSpace(n.space);
          // A navegação recarrega a página: a aba precisa já estar no espaço
          // novo, senão volta ao antigo (Bug-009).
          if (isSpaceId(n.space)) setTabSpace(n.space);
        }
      } catch {
        // Sem trocar o espaço, ainda navega: no pior caso a OS não abre
        // porque é de outro espaço — nunca uma tela quebrada.
      }
      navigateTo(ticketHref(n));
    },
    [dismissToast],
  );

  const fetchUnread = useCallback(() => {
    fetch("/api/painel/notificacoes/nao-lidas")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.count === "number") setUnread(data.count);
      })
      .catch(() => undefined);
  }, []);

  /**
   * Mesma varredura do polling de 30s (Regra 2: a Central continua sendo
   * autoridade, nada é gerado aqui — só ecoa o que a API já devolveu). No 1º
   * poll de cada carregamento só estabelece o baseline (marca tudo como
   * "visto", sem popup — Regra 3); a partir do 2º poll, qualquer id NÃO
   * visto e NÃO lido vira uma notificação nativa (Regra 4: `SeenTracker`
   * evita repetir o mesmo id entre polls/reload/abas).
   */
  const pollBrowserNotifications = useCallback(() => {
    fetch("/api/painel/notificacoes?pageSize=10")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const list: NotificationItem[] = Array.isArray(data?.notifications)
          ? data.notifications
          : [];
        const tracker = trackerRef.current;
        if (!tracker) return;

        const isBaseline = firstPollRef.current;
        firstPollRef.current = false;
        // A API devolve o mais NOVO primeiro. Os avisos entram na pilha do
        // mais antigo para o mais novo: o corte de `MAX_TOASTS` descarta os
        // primeiros a entrar, e os que devem sobreviver são os mais recentes.
        const paraAviso: NotificationItem[] = [];

        for (const n of list) {
          if (tracker.hasSeen(n.id)) continue;
          if (!isBaseline && !n.readAt) {
            showBrowserNotification(n.title, n.message, {
              tag: n.id,
              onClick: () => handleNotificationClick(n),
            });
            // Aviso na tela para chamados — SEMPRE, independente de o navegador
            // já ter permissão nativa. As duas coisas cobrem situações
            // diferentes: a nativa passa pelo sistema operacional (e some com
            // foco em tela cheia, "não perturbe", notificações silenciadas), e
            // o aviso interno é o que garante que a pessoa que está olhando o
            // painel veja a OS. Suprimir este quando há permissão deixaria
            // quem a concedeu na Fase 12 sem NENHUM aviso se o SO engolir a
            // nativa. O preço é aparecer os dois para quem ativou a nativa —
            // aceito de propósito.
            if (isTicketNotification(n)) {
              paraAviso.push(n);
            }
          }
          tracker.markSeen(n.id);
        }
        for (const n of paraAviso.reverse()) pushToast(n);
      })
      .catch(() => undefined);
  }, [handleNotificationClick, pushToast]);

  useEffect(() => {
    fetchUnread();
    pollBrowserNotifications();
    const interval = setInterval(() => {
      fetchUnread();
      pollBrowserNotifications();
    }, UNREAD_POLL_MS);
    return () => clearInterval(interval);
  }, [fetchUnread, pollBrowserNotifications]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const loadItems = useCallback(() => {
    setLoading(true);
    fetch("/api/painel/notificacoes?pageSize=10")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.notifications) setItems(data.notifications);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) loadItems();
      return next;
    });
  };

  const markRead = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((n) =>
        n.id === id && !n.readAt
          ? { ...n, readAt: new Date().toISOString() }
          : n,
      ),
    );
    setUnread((prev) => Math.max(0, prev - 1));
    markReadFireAndForget(id);
  }, []);

  const markAllRead = useCallback(() => {
    setItems((prev) =>
      prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
    );
    setUnread(0);
    fetch("/api/painel/notificacoes/ler-todas", { method: "POST" }).catch(
      () => undefined,
    );
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label="Notificações"
        aria-expanded={open}
        className={cn(
          "relative flex items-center justify-center rounded-lg text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400",
          compact ? "h-9 w-9" : "h-10 w-10",
        )}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {prefsOpen && (
        <NotificationPreferencesDialog onClose={() => setPrefsOpen(false)} />
      )}

      {open && (
        // `left-0` (não `right-0`): o botão fica perto da borda ESQUERDA da
        // sidebar — ancorar pela direita empurraria o dropdown pra fora da
        // tela à esquerda. Expandir à direita tem muito mais espaço livre.
        <div className="absolute left-0 top-full z-50 mt-1.5 w-72 max-w-[85vw] overflow-hidden rounded-lg border border-white/10 bg-navy-900 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/5 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-navy-100/30">
              Notificações
            </p>
            {unread > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="flex items-center gap-1 text-[11px] font-medium text-cyan-300 transition-colors hover:text-cyan-200"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Marcar todas como lidas
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setPrefsOpen(true);
            }}
            className="flex w-full items-center gap-1.5 border-b border-white/5 px-3 py-2 text-left text-[11px] font-medium text-navy-100/60 transition-colors hover:bg-white/[0.03] hover:text-white"
          >
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            Preferências de notificações
          </button>

          {/* Regra 6 do briefing: estado simples, sem modal — some sozinho
              se o navegador não suportar a API (unsupported). */}
          {browserPermission === "granted" && (
            <p className="flex items-center gap-1.5 border-b border-white/5 px-3 py-2 text-[11px] text-navy-100/40">
              <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Notificações do navegador: Ativadas
            </p>
          )}
          {browserPermission === "default" && (
            <button
              type="button"
              onClick={activateBrowserNotifications}
              className="flex w-full items-center gap-1.5 border-b border-white/5 px-3 py-2 text-left text-[11px] font-medium text-cyan-300 transition-colors hover:text-cyan-200"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Ativar notificações do navegador
            </button>
          )}
          {browserPermission === "denied" && (
            <p className="border-b border-white/5 px-3 py-2 text-[11px] text-navy-100/40">
              Permissão bloqueada no navegador
            </p>
          )}

          <div className="max-h-96 overflow-y-auto">
            {loading && (
              <p className="px-3 py-6 text-center text-sm text-navy-100/40">
                Carregando…
              </p>
            )}
            {!loading && items.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-navy-100/40">
                Nenhuma notificação por aqui.
              </p>
            )}
            {!loading &&
              items.map((n) => (
                <div
                  key={n.id}
                  className={cn(
                    "border-b border-white/5 px-3 py-2.5 last:border-b-0",
                    !n.readAt && "bg-white/[0.03]",
                  )}
                >
                  <div className="flex items-start gap-2">
                    {!n.readAt && (
                      <span
                        className={cn(
                          "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                          severityDotClass(n),
                        )}
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      {/* título/mensagem são sempre texto puro (nunca HTML —
                          ver Notification.title/message no schema), então
                          renderizar como texto de React já é seguro. */}
                      <p className="truncate text-sm font-medium text-white">
                        {n.title}
                      </p>
                      <p className="text-xs text-navy-100/60">{n.message}</p>
                      <p className="mt-1 text-[10px] text-navy-100/30">
                        {formatTime(n.createdAt)}
                      </p>

                      {n.type === ACTIVITY_MISSING_TYPE && (
                        <div className="mt-2 flex gap-3">
                          <Link
                            href="/dashboard/meu-dia"
                            onClick={() => markRead(n.id)}
                            className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                          >
                            Abrir Meu Dia
                          </Link>
                          <Link
                            href="/dashboard/tarefas"
                            onClick={() => markRead(n.id)}
                            className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                          >
                            Ver Tarefas
                          </Link>
                        </div>
                      )}
                      {isTicketNotification(n) && (
                        // Âncora real (abre em nova aba com Ctrl/Cmd+clique);
                        // o clique simples troca o espaço antes de navegar.
                        <a
                          href={ticketHref(n)}
                          onClick={(e) => {
                            if (
                              e.metaKey ||
                              e.ctrlKey ||
                              e.shiftKey ||
                              e.button !== 0
                            ) {
                              return;
                            }
                            e.preventDefault();
                            void openTicket(n);
                          }}
                          className="mt-2 inline-block text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                        >
                          Abrir OS
                        </a>
                      )}
                      {saasNotificationHref(n) && (
                        <Link
                          href={saasNotificationHref(n)!}
                          onClick={() => markRead(n.id)}
                          className="mt-2 inline-block text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                        >
                          Ver no painel
                        </Link>
                      )}
                      {n.type !== ACTIVITY_MISSING_TYPE &&
                        n.entityType === "task" &&
                        n.entityId && (
                          // Board de tarefas ainda não tem rota por id (abre
                          // como modal client-side) — navega pro board como
                          // melhor esforço até existir deep-link por tarefa.
                          <Link
                            href="/dashboard/tarefas"
                            onClick={() => markRead(n.id)}
                            className="mt-2 inline-block text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                          >
                            Ver tarefa
                          </Link>
                        )}
                    </div>
                    {!n.readAt && (
                      <button
                        type="button"
                        onClick={() => markRead(n.id)}
                        aria-label="Marcar como lida"
                        title="Marcar como lida"
                        className="shrink-0 rounded-md p-1 text-navy-100/40 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Aviso na tela: só enquanto a aplicação está aberta, sem permissão do
          navegador. Portal no <body> — dentro da sidebar, um ancestral com
          transform/overflow prenderia ou cortaria o `fixed`. Título e
          mensagem são texto puro (nunca HTML). */}
      {toasts.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="region"
            aria-label="Avisos de chamados"
            aria-live="polite"
            className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                role="status"
                className="pointer-events-auto rounded-lg border border-cyan-400/30 bg-navy-900 p-3 shadow-2xl"
              >
                <div className="flex items-start gap-2">
                  <BellRing
                    className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white">
                      {t.title}
                    </p>
                    <p className="mt-0.5 text-xs text-navy-100/70">
                      {t.message}
                    </p>
                    <a
                      href={ticketHref(t)}
                      onClick={(e) => {
                        if (
                          e.metaKey ||
                          e.ctrlKey ||
                          e.shiftKey ||
                          e.button !== 0
                        ) {
                          return;
                        }
                        e.preventDefault();
                        void openTicket(t);
                      }}
                      className="mt-2 inline-block text-[11px] font-medium text-cyan-300 hover:text-cyan-200"
                    >
                      Abrir OS
                    </a>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(t.id)}
                    aria-label="Fechar aviso"
                    className="shrink-0 rounded-md p-1 text-navy-100/40 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
