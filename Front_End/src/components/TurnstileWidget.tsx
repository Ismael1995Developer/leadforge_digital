"use client";

import { useEffect, useRef } from "react";

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      theme?: "light" | "dark" | "auto";
    },
  ) => string;
  reset: (id?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Renderiza o widget do Cloudflare Turnstile e devolve o token via `onToken`.
 * `resetKey`: mude o valor para forçar um novo desafio (ex.: após erro de login).
 * `theme` (Feature-036): o do fundo da página — `dark` (padrão, telas escuras)
 * ou `light` (checkout claro); `auto` segue o sistema.
 */
export function TurnstileWidget({
  siteKey,
  onToken,
  resetKey = 0,
  theme = "dark",
}: {
  siteKey: string;
  onToken: (token: string) => void;
  resetKey?: number;
  theme?: "light" | "dark" | "auto";
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let poll: ReturnType<typeof setInterval> | null = null;

    const render = () => {
      if (cancelled || !ref.current || !window.turnstile || widgetId.current) {
        return;
      }
      widgetId.current = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        callback: (t) => onToken(t),
        "expired-callback": () => onToken(""),
        "error-callback": () => onToken(""),
        theme,
      });
    };

    if (window.turnstile) {
      render();
    } else {
      const existing = document.querySelector(
        'script[src^="https://challenges.cloudflare.com/turnstile"]',
      );
      if (!existing) {
        const s = document.createElement("script");
        s.src = SCRIPT_SRC;
        s.async = true;
        s.defer = true;
        s.onload = render;
        document.head.appendChild(s);
      }
      poll = setInterval(() => {
        if (window.turnstile) {
          if (poll) clearInterval(poll);
          render();
        }
      }, 200);
    }

    return () => {
      cancelled = true;
      if (poll) clearInterval(poll);
    };
  }, [siteKey, onToken, theme]);

  useEffect(() => {
    if (resetKey > 0 && widgetId.current && window.turnstile) {
      window.turnstile.reset(widgetId.current);
      onToken("");
    }
  }, [resetKey, onToken]);

  return <div ref={ref} className="flex justify-center" />;
}
