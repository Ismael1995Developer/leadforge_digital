/**
 * Guard de autenticação para route handlers do painel.
 * Lança `UnauthorizedError` (→ 401 via `handleApiError`) quando não há sessão.
 */

import { auth } from "@/auth";
import { UnauthorizedError } from "@/lib/api";

export interface AuthUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
}

/** Exige sessão ativa; retorna o usuário ou lança UnauthorizedError. */
export async function requireAuth(): Promise<AuthUser> {
  const session = await auth();
  const user = session?.user as AuthUser | undefined;
  if (!user?.id) throw new UnauthorizedError();
  return user;
}
