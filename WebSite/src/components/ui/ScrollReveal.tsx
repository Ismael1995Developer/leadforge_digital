"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@website/utils/cn";

interface ScrollRevealProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Entrada discreta ao rolar a página: reaproveita a keyframe `fadeInUp` já
 * usada em outras páginas (ver globals.css).
 */
export function ScrollReveal({ children, className }: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -60px 0px" },
    );
    observer.observe(el);

    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={cn(
        "motion-reduce:opacity-100",
        visible ? "animate-fade-in-up" : "opacity-0",
        className,
      )}
    >
      {children}
    </div>
  );
}
