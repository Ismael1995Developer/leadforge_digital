"use client";

/**
 * Cliente HTTP das telas `/flow` (Feature-017.6).
 *
 * Uma função só para falar com a API, devolvendo o que a tela precisa para
 * decidir o estado: sucesso, status, mensagem do servidor e o `code` de plano
 * (`PLAN_LIMIT` / `PLAN_READ_ONLY`). Nunca lança: erro de rede vira resultado.
 * A tela mostra o que o servidor decidiu; não calcula limite nem permissão.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export interface ApiError {
  status: number;
  code: string | null;
  message: string;
  /** Corpo da resposta de erro (ex.: lista de duplicatas num 409). */
  body?: unknown;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };

const REDE: ApiError = {
  status: 0,
  code: null,
  message: "Não foi possível conectar. Verifique a internet e tente de novo.",
};

export async function flowFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, init);
    const body = (await res.json().catch(() => null)) as
      | (T & { error?: string; code?: string })
      | null;
    if (!res.ok) {
      return {
        ok: false,
        error: {
          status: res.status,
          code: typeof body?.code === "string" ? body.code : null,
          body,
          message:
            typeof body?.error === "string"
              ? body.error
              : "Não foi possível concluir a operação.",
        },
      };
    }
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, error: REDE };
  }
}

export const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export type Resource<T> =
  | { state: "loading" }
  | { state: "error"; error: ApiError }
  | { state: "ready"; data: T };

/** Carrega uma URL e permite recarregar. Ignora resposta de requisição velha. */
export function useFlowResource<T>(url: string) {
  const [value, setValue] = useState<Resource<T>>({ state: "loading" });
  const ultima = useRef(0);

  const reload = useCallback(async () => {
    const id = ++ultima.current;
    const result = await flowFetch<T>(url);
    if (id !== ultima.current) return;
    setValue(
      result.ok
        ? { state: "ready", data: result.data }
        : { state: "error", error: result.error },
    );
  }, [url]);

  useEffect(() => {
    // Carga inicial: o estado de "loading" já é o valor inicial.
    void reload();
  }, [reload]);

  return { value, reload };
}
