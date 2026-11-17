"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/utils/utils";

export interface TabBarItem {
  href: string;
  label: string;
  /**
   * Ícone JÁ renderizado (`<Users className="h-3.5 w-3.5" aria-hidden="true" />`),
   * nunca o componente: quem monta as abas costuma ser componente de servidor,
   * e componente não atravessa a fronteira servidor → cliente (Bug-035).
   */
  icon?: ReactNode;
}

/**
 * Abas por ROTA (cada aba é uma página, endereçável e com Voltar do
 * navegador). É navegação, não `role="tablist"`: links com `aria-current`.
 * A aba ativa é a de maior prefixo da URL, então `/a/b/1` mantém `/a/b`.
 *
 * Mesmo visual das abas locais do painel (GastosVariaveisView,
 * RelatoriosView), que continuam com a marcação própria por serem estado
 * local, não rota.
 */
export function TabBar({
  items,
  ariaLabel,
  className,
}: {
  items: TabBarItem[];
  ariaLabel: string;
  className?: string;
}) {
  const pathname = usePathname() ?? "";
  const active = activeHref(
    items.map((i) => i.href),
    pathname,
  );

  return (
    <nav aria-label={ariaLabel} className={className}>
      <ul className="flex gap-1 overflow-x-auto rounded-lg border border-white/10 p-1">
        {items.map(({ href, label, icon }) => {
          const current = href === active;
          return (
            <li key={href} className="shrink-0">
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400",
                  current
                    ? "bg-white/10 text-white"
                    : "text-navy-100/60 hover:text-white",
                )}
              >
                {icon ?? null}
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Maior href que é a própria rota ou prefixo dela (por segmento). */
export function activeHref(hrefs: string[], pathname: string): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    const match = pathname === href || pathname.startsWith(href + "/");
    if (match && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
