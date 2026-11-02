"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown } from "lucide-react";
import { setActiveSpace } from "@backend/lib/spaces/actions";
import { setTabSpace } from "@backend/lib/spaces/tab-space";
import type { SpaceOption, SpaceId } from "@backend/lib/spaces/config";

/**
 * Seletor de espaço de trabalho (estilo ClickUp). Troca o cookie via server
 * action e dá refresh — o painel inteiro re-renderiza no novo espaço.
 */
export function SpaceSwitcher({
  options,
  activeId,
}: {
  options: SpaceOption[];
  activeId: SpaceId;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  const active = options.find((o) => o.id === activeId) ?? options[0];

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const select = (id: SpaceId) => {
    setOpen(false);
    if (id === activeId) return;
    startTransition(async () => {
      // Antes do refresh: as requisições desta aba já saem no espaço novo.
      setTabSpace(id);
      await setActiveSpace(id);
      router.refresh();
    });
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={pending}
        className="flex w-full items-center gap-2.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-left transition-colors hover:bg-white/10 disabled:opacity-60"
      >
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${active.accent.badge} text-sm font-black leading-none text-white`}
        >
          {active.initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-white">
            {active.name}
          </span>
          <span className="block truncate text-[11px] text-navy-100/40">
            {active.tagline}
          </span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-navy-100/40" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1.5 overflow-hidden rounded-lg border border-white/10 bg-navy-900 shadow-2xl">
          <p className="border-b border-white/5 px-3 py-2 text-[10px] font-semibold uppercase tracking-widest text-navy-100/30">
            Trocar de espaço
          </p>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => select(o.id)}
              className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-white/5"
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${o.accent.badge} text-sm font-black leading-none text-white`}
              >
                {o.initial}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-white">
                  {o.name}
                </span>
                <span className="block truncate text-[11px] text-navy-100/40">
                  {o.tagline}
                </span>
              </span>
              {o.id === activeId && (
                <Check className={`h-4 w-4 shrink-0 ${o.accent.text}`} />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
