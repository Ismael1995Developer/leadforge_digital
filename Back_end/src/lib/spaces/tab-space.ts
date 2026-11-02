/**
 * Espaço por aba do painel (Bug-009).
 *
 * O cookie `lf_space` é um só por navegador: trocar de espaço numa aba fazia
 * as outras — ainda pintadas no espaço antigo — gravarem no novo. Cada aba
 * guarda o seu espaço em `sessionStorage` (próprio da aba, sobrevive ao F5) e
 * toda requisição para a mesma origem leva `SPACE_HEADER` com ele: chamadas
 * `/api/painel/*`, server actions e navegações do App Router, que usam o
 * `fetch` global. O servidor só aceita o header dentre os espaços permitidos
 * (`getActiveSpaceId`). O cookie continua sendo o padrão de uma aba nova.
 *
 * Só roda no navegador; `withTabSpace` e `readSpaceCookie` são puras.
 */

import { SPACE_COOKIE, SPACE_HEADER, isSpaceId, type SpaceId } from "./config";

const STORAGE_KEY = "leadforge:espaco-da-aba";

let current: SpaceId | null = null;

/** Espaço guardado por esta aba (null: aba nova ou storage indisponível). */
export function readTabSpace(): SpaceId | null {
  try {
    const value = window.sessionStorage.getItem(STORAGE_KEY);
    return isSpaceId(value) ? value : null;
  } catch {
    return null;
  }
}

/** Fixa o espaço desta aba — chamar ANTES de trocar o cookie e dar refresh. */
export function setTabSpace(space: SpaceId): void {
  current = space;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, space);
  } catch {
    // Sem storage (modo restrito): vale só enquanto a página estiver aberta.
  }
}

export function currentTabSpace(): SpaceId | null {
  return current;
}

/**
 * Devolve o cookie ao espaço desta aba, com os mesmos atributos de
 * `setActiveSpace`. Não é poder novo: o cookie nunca foi httpOnly e o
 * servidor só aceita espaço permitido (`getActiveSpaceId`).
 */
export function writeSpaceCookie(space: SpaceId): void {
  document.cookie = `${SPACE_COOKIE}=${space}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

/** Valor do cookie de espaço em `document.cookie`. */
export function readSpaceCookie(cookieString: string): SpaceId | null {
  for (const part of cookieString.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SPACE_COOKIE) {
      const value = decodeURIComponent(rest.join("="));
      return isSpaceId(value) ? value : null;
    }
  }
  return null;
}

/**
 * `init` com o espaço da aba quando o destino é a mesma origem. Outra origem
 * ou header já posto por quem chamou: devolve `init` intacto.
 */
export function withTabSpace(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  space: SpaceId,
  origin: string,
): RequestInit | undefined {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  let target: URL;
  try {
    target = new URL(raw, origin);
  } catch {
    return init;
  }
  if (target.origin !== origin) return init;
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  if (headers.has(SPACE_HEADER)) return init;
  headers.set(SPACE_HEADER, space);
  return { ...init, headers };
}

type TabSpaceFetch = typeof fetch & { __leadforgeTabSpace?: true };

/** Envolve o `fetch` global uma vez; devolve a função que desfaz. */
export function installTabSpaceFetch(): () => void {
  const original = window.fetch as TabSpaceFetch;
  if (original.__leadforgeTabSpace) return () => {};
  const wrapped: TabSpaceFetch = (input, init) => {
    const space = current;
    return original(
      input,
      space ? withTabSpace(input, init, space, window.location.origin) : init,
    );
  };
  wrapped.__leadforgeTabSpace = true;
  window.fetch = wrapped;
  return () => {
    if (window.fetch === wrapped) window.fetch = original;
  };
}
