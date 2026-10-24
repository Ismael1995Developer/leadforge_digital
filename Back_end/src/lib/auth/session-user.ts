/**
 * Token da sessão (JWT do Auth.js) -> `session.user` que o domínio lê.
 *
 * O backend NestJS (`auth/session-from-cookie.ts`) usa esta função; o Next
 * continua com o callback `session` de `Front_End/src/auth.config.ts`, que
 * não foi tocado (caminho crítico do login). `auth.config.test.ts` prova que
 * os dois produzem os mesmos campos — mudar um lado sem o outro quebra o teste.
 *
 * Puro de propósito (sem Prisma, sem Node).
 */

import type { RequestSessionUser } from "./request-context";

export interface SessionTokenClaims {
  id?: unknown;
  name?: unknown;
  email?: unknown;
  role?: unknown;
  spaces?: unknown;
  whatsappSpaces?: unknown;
  tenantId?: unknown;
}

export function sessionUserFromToken(
  token: SessionTokenClaims,
): RequestSessionUser {
  return {
    id: token.id as string,
    name: (token.name as string | null | undefined) ?? null,
    email: (token.email as string | null | undefined) ?? null,
    role: token.role as string,
    spaces: (token.spaces as string[]) ?? [],
    whatsappSpaces: (token.whatsappSpaces as string[]) ?? [],
    tenantId: token.tenantId as string,
  };
}
