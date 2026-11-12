"use client";

/**
 * Moldura do cliente SaaS (Feature-017.6): cabeçalho com a organização e a
 * navegação das áreas do plano. Só mostra o que o plano tem; módulo planejado
 * (D40) não é anunciado na navegação, só na página do plano.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { FlowAnnouncements } from "./FlowAnnouncements";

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
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
          >
            Sair
          </button>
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
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <FlowAnnouncements />
      <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
