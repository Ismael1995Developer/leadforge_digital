"use client";

/**
 * Moldura do cliente SaaS (Feature-017.6): cabeçalho com a organização e a
 * navegação das áreas do plano. Só mostra o que o plano tem; módulo planejado
 * (D40) não é anunciado na navegação, só na página do plano.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { FlowAnnouncements } from "./FlowAnnouncements";
import { FlowNotificationBell } from "./FlowNotificationBell";
import { FlowNps } from "./FlowNps";
import { flowFetch } from "./api";

export interface FlowNavItem {
  href: string;
  label: string;
}

export function FlowShell({
  organizationName,
  nav,
  children,
}: {
  organizationName: string;
  nav: FlowNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  // Novidades não lidas, para o contador da navegação. Falha some em silêncio.
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let alive = true;
    void flowFetch<{ unread: number }>("/api/flow/novidades").then((res) => {
      if (alive && res.ok && typeof res.data?.unread === "number") {
        setUnread(res.data.unread);
      }
    });
    const clear = () => setUnread(0);
    window.addEventListener("flow:novidades-lidas", clear);
    return () => {
      alive = false;
      window.removeEventListener("flow:novidades-lidas", clear);
    };
  }, []);
  const active = (href: string) =>
    href === "/flow" ? pathname === "/flow" : pathname.startsWith(href);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">LeadForge Flow</p>
            <p className="truncate text-base font-semibold">
              {organizationName}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <FlowNotificationBell />
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
            >
              Sair
            </button>
          </div>
        </div>
        <nav
          aria-label="Áreas do Flow"
          className="mx-auto w-full max-w-6xl px-4"
        >
          <ul className="flex gap-1 overflow-x-auto pb-2">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active(item.href) ? "page" : undefined}
                  className={`block whitespace-nowrap rounded-md px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 ${
                    active(item.href)
                      ? "bg-muted font-semibold text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }`}
                >
                  {item.label}
                  {item.href === "/flow/novidades" && unread > 0 ? (
                    <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                      {unread}
                      <span className="sr-only"> não lidas</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <FlowAnnouncements />
      <FlowNps />
      <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
