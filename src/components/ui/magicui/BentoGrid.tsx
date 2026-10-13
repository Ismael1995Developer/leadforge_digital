/**
 * Grade em mosaico ("bento") com cartões de tamanhos diferentes.
 * Adaptado de Magic UI "Bento Grid" (MIT — ver LICENSE.md nesta pasta).
 * Diferenças: Tailwind 3, ícones lucide, visual de vidro neon da LeadForge
 * (borda e brilho que seguem o cursor, via `MagicCard`) e nenhum conteúdo
 * escondido atrás de hover — título e texto ficam sempre visíveis (teclado e
 * toque não têm hover).
 */

import type { ElementType, ReactNode } from "react";
import { cn } from "@/utils/utils";
import { MagicCard } from "./MagicCard";

export function BentoGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid w-full auto-rows-[16.5rem] grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function BentoCard({
  titulo,
  descricao,
  Icon,
  fundo,
  className,
  corIcone = "text-cyan-300",
}: {
  titulo: string;
  descricao: string;
  Icon: ElementType;
  /** Ilustração decorativa no topo do cartão. */
  fundo: ReactNode;
  /** Classes de grade do cartão (ex.: `md:col-span-2`). */
  className?: string;
  /** Cor do ícone (classe de texto). */
  corIcone?: string;
}) {
  return (
    <MagicCard
      className={cn("h-full", className)}
      fundoClassName="bg-gradient-to-b from-[#0b1730]/95 to-[#070f22]/95"
      corBorda="rgba(148, 163, 184, 0.16)"
      de="#22d3ee"
      para="#8b5cf6"
      brilho="rgba(34, 211, 238, 0.09)"
      tamanho={280}
    >
      <article className="group relative flex h-full transform-gpu flex-col justify-end overflow-hidden rounded-2xl">
        {/* aresta superior iluminada */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/60 to-transparent"
        />
        {/* ilustração: apaga em direção ao texto */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [-webkit-mask-image:linear-gradient(to_bottom,black_30%,transparent_62%)] [mask-image:linear-gradient(to_bottom,black_30%,transparent_62%)]"
        >
          {fundo}
        </div>

        <div className="relative z-10 flex transform-gpu flex-col gap-2 p-6 transition-transform duration-300 lg:group-hover:-translate-y-1">
          <span className="mb-1 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] shadow-[0_0_18px_rgba(34,211,238,0.25)] ring-1 ring-inset ring-white/[0.05] backdrop-blur">
            <Icon
              className={cn(
                "h-5 w-5 drop-shadow-[0_0_6px_currentColor]",
                corIcone,
              )}
            />
          </span>
          <h3 className="text-xl font-bold text-white">{titulo}</h3>
          <p className="max-w-md text-sm leading-relaxed text-slate-300/80">
            {descricao}
          </p>
        </div>
      </article>
    </MagicCard>
  );
}
