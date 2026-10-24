"use client";

/**
 * Cartão com borda em degradê e brilho que seguem o cursor.
 * Adaptado de Magic UI "Magic Card" (MIT — ver LICENSE.md nesta pasta).
 * Diferenças: posição do cursor em variáveis CSS escritas direto no elemento
 * (sem framer-motion e sem re-render a cada movimento), sem `next-themes`.
 * Sem mouse (toque, teclado), fica a borda estática — o conteúdo não depende
 * do efeito.
 */

import {
  useRef,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/utils/utils";

interface MagicCardProps {
  children: ReactNode;
  className?: string;
  /** Fundo do miolo do cartão (classes Tailwind). */
  fundoClassName?: string;
  /** Cor da borda quando o cursor está longe. */
  corBorda?: string;
  /** Espessura da borda, em px. */
  espessuraBorda?: number;
  /** Raio do degradê que segue o cursor, em px. */
  tamanho?: number;
  de?: string;
  para?: string;
  /** Cor do brilho interno que segue o cursor. */
  brilho?: string;
}

export function MagicCard({
  children,
  className,
  fundoClassName = "bg-white dark:bg-navy-950",
  corBorda = "rgba(15, 23, 42, 0.10)",
  espessuraBorda = 1,
  tamanho = 240,
  de = "#22d3ee",
  para = "#fb923c",
  brilho = "rgba(34, 211, 238, 0.10)",
}: MagicCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const longe = `-${tamanho}px`;

  function mover(e: PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mc-x", `${e.clientX - r.left}px`);
    el.style.setProperty("--mc-y", `${e.clientY - r.top}px`);
  }

  function sair() {
    ref.current?.style.setProperty("--mc-x", longe);
    ref.current?.style.setProperty("--mc-y", longe);
  }

  return (
    <div
      ref={ref}
      onPointerMove={mover}
      onPointerLeave={sair}
      className={cn("group/mc relative rounded-2xl", className)}
      style={
        {
          "--mc-x": longe,
          "--mc-y": longe,
          "--mc-tam": `${tamanho}px`,
        } as CSSProperties
      }
    >
      {/* borda: degradê no cursor sobre a cor base */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
        style={{
          background: `radial-gradient(var(--mc-tam) circle at var(--mc-x) var(--mc-y), ${de}, ${para}, ${corBorda} 100%)`,
        }}
      />
      <div
        aria-hidden
        className={cn("absolute rounded-[inherit]", fundoClassName)}
        style={{ inset: espessuraBorda }}
      />
      {/* brilho interno no cursor */}
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover/mc:opacity-100"
        style={{
          inset: espessuraBorda,
          background: `radial-gradient(var(--mc-tam) circle at var(--mc-x) var(--mc-y), ${brilho}, transparent 100%)`,
        }}
      />
      <div className="relative h-full">{children}</div>
    </div>
  );
}
