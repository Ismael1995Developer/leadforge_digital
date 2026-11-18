/**
 * Paginação por página (Feature-045.4) — o padrão que já se repetia em
 * `clientes/comercial.ts`, `notificacoes`, `auditoria` e `monitoramento`:
 * página a partir de 1, tamanho padrão e teto. O navegador nunca pede "tudo":
 * valor ausente, inválido ou acima do teto cai no padrão/teto.
 */

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface PageArgs {
  page: number;
  pageSize: number;
  /** Prontos para o Prisma. */
  skip: number;
  take: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

function toInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

export function pageArgs(
  page?: unknown,
  pageSize?: unknown,
  { defaultSize = DEFAULT_PAGE_SIZE, maxSize = MAX_PAGE_SIZE } = {},
): PageArgs {
  const p = toInt(page);
  const s = toInt(pageSize);
  const safePage = p !== null && p >= 1 ? p : 1;
  const safeSize = s !== null && s >= 1 ? Math.min(s, maxSize) : defaultSize;
  return {
    page: safePage,
    pageSize: safeSize,
    skip: (safePage - 1) * safeSize,
    take: safeSize,
  };
}
