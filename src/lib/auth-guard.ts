/**
 * Guard de autenticação para route handlers do painel.
 * Lança `UnauthorizedError` (→ 401 via `handleApiError`) quando não há sessão.
 */

import { auth } from "@/auth";
import { UnauthorizedError, ForbiddenError } from "@/lib/api";

export interface AuthUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  spaces?: string[];
  whatsappSpaces?: string[];
  tenantId?: string;
}

/** Exige sessão ativa; retorna o usuário ou lança UnauthorizedError. */
export async function requireAuth(): Promise<AuthUser> {
  const session = await auth();
  const user = session?.user as AuthUser | undefined;
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/** Exige sessão de administrador; lança 403 se for colaborador. */
export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.role !== "admin") throw new ForbiddenError();
  return user;
}
