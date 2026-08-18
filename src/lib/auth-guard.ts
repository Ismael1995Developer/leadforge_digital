/**
 * Guard de autenticação para route handlers do painel.
 * Lança `UnauthorizedError` (→ 401 via `handleApiError`) quando não há sessão.
 */

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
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

/**
 * Mesma checagem de `requireMasterAdmin()`, sem lançar — para decidir o que
 * RENDERIZAR (ex.: mostrar o ícone de Observabilidade em Configurações),
 * nunca para proteger dado ou rota (isso continua sendo `requireMasterAdmin()`
 * no backend; esconder um link não é controle de acesso).
 */
export async function isMasterAdmin(userId: string): Promise<boolean> {
  const record = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, active: true, isMasterAdmin: true },
  });
  return Boolean(
    record?.active && record.role === "admin" && record.isMasterAdmin,
  );
}

/**
 * Exige Administrador Master (Fase 7 — observabilidade). NÃO é um terceiro
 * valor de `role` — isso quebraria `requireAdmin()` e qualquer guard que
 * compara `role === "admin"`. É uma flag adicional (`User.isMasterAdmin`),
 * default `false`, que o CRUD de usuários (`lib/usuarios`) nunca expõe —
 * só é ligada por escrita direta no banco.
 *
 * Faz leitura própria do banco (não confia no JWT da sessão, que só é
 * repovoado no login): revogar o privilégio direto no banco vale na
 * próxima chamada, sem esperar o usuário deslogar. Custo de uma query a
 * mais é aceitável — este guard protege só a superfície mais sensível
 * (observabilidade), não é chamado em toda requisição do painel.
 */
export async function requireMasterAdmin(): Promise<AuthUser> {
  const user = await requireAuth();
  if (!(await isMasterAdmin(user.id))) throw new ForbiddenError();
  return user;
}
