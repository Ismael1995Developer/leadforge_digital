"use client";

/**
 * Sino do cliente (Feature-053.3): contador de não lidas e atalho para a
 * central. Consulta barata (`/contagem`) ao abrir, a cada minuto e quando a aba
 * volta a ficar visível; aba escondida não consulta. Falha some em silêncio.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { flowFetch } from "./api";

export const NOTIFICATIONS_CHANGED = "flow:notificacoes-mudou";
const POLL_MS = 60_000;

/** Contador do sino: "9+" a partir de 10 (o servidor limita em 99). */
export function bellLabel(n: number): string {
  return n > 9 ? "9+" : String(n);
}

export function FlowNotificationBell() {
  const [unread, setUnread] = useState(0);

  const load = useCallback(async () => {
    if (typeof document !== "undefined" && document.hidden) return;
    const res = await flowFetch<{ unread: number }>(
      "/api/flow/notificacoes/contagem",
    );
    if (res.ok && typeof res.data?.unread === "number") {
      setUnread(res.data.unread);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(NOTIFICATIONS_CHANGED, onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onVisible);
    };
  }, [load]);

  return (
    <Link
      href="/flow/notificacoes"
      aria-label={
        unread > 0
          ? `Notificações, ${unread} não lidas`
          : "Notificações, nenhuma não lida"
      }
      className="relative inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          className="absolute right-0.5 top-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground"
        >
          {bellLabel(unread)}
        </span>
      ) : null}
    </Link>
  );
}
