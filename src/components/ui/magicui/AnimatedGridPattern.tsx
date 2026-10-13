"use client";

/**
 * Grade de fundo com quadrados que acendem e apagam devagar.
 * Adaptado de Magic UI "Animated Grid Pattern" (MIT — ver LICENSE.md nesta
 * pasta). Diferenças: animação em CSS (sem framer-motion), menos quadrados,
 * só anima quando está na tela e nada anima com `prefers-reduced-motion` —
 * aí fica só a grade estática.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
} from "react";
import { cn } from "@/utils/utils";

interface Quadrado {
  id: number;
  /** Muda a cada reposicionamento: o <rect> remonta e a animação recomeça. */
  geracao: number;
  x: number;
  y: number;
}

interface AnimatedGridPatternProps extends ComponentPropsWithoutRef<"svg"> {
  /** Lado de cada célula, em px. */
  width?: number;
  height?: number;
  numSquares?: number;
  /** Opacidade máxima de um quadrado aceso (0–1). */
  maxOpacity?: number;
  /** Duração de um ciclo acende-apaga, em segundos. */
  duration?: number;
}

export function AnimatedGridPattern({
  width = 48,
  height = 48,
  numSquares = 20,
  maxOpacity = 0.15,
  duration = 4,
  className,
  ...props
}: AnimatedGridPatternProps) {
  const id = useId();
  const ref = useRef<SVGSVGElement>(null);
  const [dim, setDim] = useState({ w: 0, h: 0 });
  const [ativo, setAtivo] = useState(false);
  const [quadrados, setQuadrados] = useState<Quadrado[]>([]);

  const sortear = useCallback(
    () => ({
      x: Math.floor((Math.random() * dim.w) / width),
      y: Math.floor((Math.random() * dim.h) / height),
    }),
    [dim, width, height],
  );

  // Tamanho real do fundo.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setDim({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Só anima na tela e sem pedido de movimento reduzido. Com movimento
  // reduzido o CSS global encurta as animações a ~0 ms — o reposicionamento
  // no fim de cada ciclo viraria um laço; por isso os quadrados nem montam.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduzir = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduzir) return;
    const io = new IntersectionObserver(([entry]) =>
      setAtivo(entry.isIntersecting),
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Sorteio no cliente (nunca no servidor: evitaria divergência de hidratação).
  useEffect(() => {
    if (!dim.w || !dim.h) return;
    setQuadrados(
      Array.from({ length: numSquares }, (_, i) => ({
        id: i,
        geracao: 0,
        ...sortear(),
      })),
    );
  }, [dim, numSquares, sortear]);

  const reposicionar = (quadradoId: number) =>
    setQuadrados((atual) =>
      atual.map((q) =>
        q.id === quadradoId
          ? { ...q, geracao: q.geracao + 1, ...sortear() }
          : q,
      ),
    );

  return (
    <svg
      ref={ref}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full",
        className,
      )}
      {...props}
    >
      <defs>
        <pattern
          id={id}
          width={width}
          height={height}
          patternUnits="userSpaceOnUse"
          x={-1}
          y={-1}
        >
          <path d={`M.5 ${height}V.5H${width}`} fill="none" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} strokeWidth={0} />
      {ativo && (
        <svg x={-1} y={-1} className="overflow-visible">
          {quadrados.map((q, i) => (
            <rect
              key={`${q.id}-${q.geracao}`}
              width={width - 1}
              height={height - 1}
              x={q.x * width + 1}
              y={q.y * height + 1}
              fill="currentColor"
              strokeWidth={0}
              className="lf-grid-quadrado"
              style={
                {
                  animationDuration: `${duration}s`,
                  // atraso escalonado só na primeira vez
                  animationDelay: q.geracao === 0 ? `${i * 0.2}s` : "0s",
                  "--lf-grid-max": maxOpacity,
                } as CSSProperties
              }
              onAnimationEnd={() => reposicionar(q.id)}
            />
          ))}
        </svg>
      )}
    </svg>
  );
}
