"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Check, CheckCheck } from "lucide-react";
import { cn } from "@/utils/utils";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Fallback de polling (mesmo padrão de `WhatsAppProvider`) — o sino não tem
 *  push/SSE nesta fase, só atualiza o contador periodicamente. */
const UNREAD_POLL_MS = 30_000;

const ACTIVITY_MISSING_TYPE = "task.activity_missing";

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
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const fetchUnread = useCallback(() => {
    fetch("/api/painel/notificacoes/nao-lidas")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.count === "number") setUnread(data.count);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    fetchUnread();
    const interval = setInterval(fetchUnread, UNREAD_POLL_MS);
    return () => clearInterval(interval);
  }, [fetchUnread]);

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
    fetch(`/api/painel/notificacoes/${id}/ler`, { method: "POST" }).catch(
      () => undefined,
    );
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
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400"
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
    </div>
  );
}
