/**
 * Incorporação da lista de espera em outros sites (Feature-058.5). Quem controla
 * quem pode embutir o formulário é o cabeçalho `frame-ancestors`: ele vem da
 * lista de origens que o Master cadastrou NA LISTA (`embedOrigins`), nunca do
 * pedido. Lista inexistente, rascunho ou sem origens: só o próprio site.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { SLUG_PATTERN } from "./repository";
import { normalizeEmbedOrigin } from "./admin";

type Db = PrismaClient | Prisma.TransactionClient;

/** Valor do `Content-Security-Policy` para a página de embed. */
export function frameAncestorsPolicy(origins: readonly string[]): string {
  const safe = origins
    .map((o) => normalizeEmbedOrigin(o))
    .filter((o): o is string => o !== null);
  return `frame-ancestors 'self'${safe.length ? ` ${[...new Set(safe)].join(" ")}` : ""}`;
}

/** Origens permitidas da lista, ou `[]` se ela não existe ou não está aberta. */
export async function getEmbedOrigins(db: Db, slug: string): Promise<string[]> {
  if (!SLUG_PATTERN.test(slug) || slug.length > 80) return [];
  const list = await db.saasWaitlist.findFirst({
    where: { slug, deletedAt: null, status: "OPEN" },
    select: { embedOrigins: true },
  });
  return list?.embedOrigins ?? [];
}
