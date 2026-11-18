"use client";

import { useCallback, useEffect, useRef } from "react";

/** Espera, sem digitação, antes de buscar (Feature-045.3). */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * Só a última busca vale (Feature-045.3). Cada chamada de `next()` aborta a
 * requisição anterior e devolve o `signal` da nova — assim a resposta de uma
 * busca velha nunca sobrescreve a da busca nova, e o servidor para de
 * trabalhar no que ninguém vai ver. Também aborta ao desmontar.
 *
 *   const nextSignal = useLatestRequest();
 *   const res = await fetch(url, { signal: nextSignal() });
 */
export function useLatestRequest(): () => AbortSignal {
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  return useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    return controller.signal;
  }, []);
}

/** Erro de requisição cancelada de propósito: não é falha para o usuário. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
