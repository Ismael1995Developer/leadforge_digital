/**
 * Escopo de tenant dos Tickets nesta fase: SINGLE-TENANT, dono `leadforge`.
 *
 * Decisão do proprietário (ver docs/architecture.md, "Escopo multi-tenant desta
 * fase"): o projeto Tickets MyFamily opera só no tenant `leadforge`. O
 * multi-tenant completo é projeto futuro; nada aqui o antecipa — sem seletor de
 * tenant, sem onboarding, sem leitura de `DEFAULT_TENANT_ID`.
 *
 * O que este módulo garante, no BACKEND:
 *
 * 1. O DONO dos chamados é uma constante do servidor. Nunca a sessão do
 *    visitante (portal público), nem cookie, corpo ou `getCurrentTenantId()`.
 * 2. Só opera Tickets quem PROVA acesso ao `leadforge` no banco:
 *    - vínculo ATIVO no tenant (e tenant ativo); ou
 *    - Master (opera a plataforma inteira); ou
 *    - conta LEGADA — nenhuma linha de vínculo, nunca. Sempre operou no tenant
 *      padrão, e recusá-la agora derrubaria a equipe de hoje. É a mesma exceção
 *      estreita de `notificacoes/tenant.ts`.
 *    Quem tem vínculo SÓ em outro tenant, ou teve o do `leadforge` revogado, é
 *    recusado (403): estar autenticado, ou ser admin, não é autorização.
 *
 * O papel de cada rota continua o que era (`requireAuth`, `requireAdmin`,
 * `requireTenantAdmin`): estes guards ACRESCENTAM a prova de tenant, não
 * trocam o nível de permissão.
 */

import { ForbiddenError } from "@backend/lib/api";
import {
  isMasterAdmin,
  requireAdmin,
  requireAuth,
  type AuthUser,
} from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { assertTenantMembership } from "@backend/lib/tenant/assert-membership";
import {
  requireTenantAdmin,
  type AdminAccess,
} from "@backend/lib/tenant/ownership";

/** O tenant dono dos Tickets. Uma constante de propósito: é a decisão. */
export const TICKETS_TENANT_ID = "leadforge";

const SEM_ACESSO = "Sem acesso aos Tickets.";

/** Recusa (403) quem não prova acesso ao tenant dos Tickets. */
export async function assertTicketsAccess(user: { id: string }): Promise<void> {
  const master = await isMasterAdmin(user.id);
  try {
    await assertTenantMembership({
      user,
      tenantId: TICKETS_TENANT_ID,
      master,
    });
    return;
  } catch (error) {
    if (!(error instanceof ForbiddenError)) throw error;
  }

  // Legado: nunca teve vínculo com tenant nenhum. Só vale se o tenant existe e
  // está ativo — não há "padrão" sem ele.
  const vinculos = await prisma.tenantMembership.count({
    where: { userId: user.id },
  });
  if (vinculos === 0) {
    const ativo = await prisma.tenant.findFirst({
      where: { id: TICKETS_TENANT_ID, active: true },
      select: { id: true },
    });
    if (ativo) return;
  }
  // Mensagem única: não revela se o vínculo é de outro tenant, revogado ou
  // inexistente.
  throw new ForbiddenError(SEM_ACESSO);
}

/** Sessão + acesso aos Tickets (lista, detalhe, anexo…). */
export async function requireTicketsUser(): Promise<AuthUser> {
  const user = await requireAuth();
  await assertTicketsAccess(user);
  return user;
}

/** Administrador + acesso aos Tickets (triagem, tarefa, vínculo, reenvio…). */
export async function requireTicketsAdmin(): Promise<AuthUser> {
  const user = await requireAdmin();
  await assertTicketsAccess(user);
  return user;
}

/**
 * Dono da conta (ou Master) + o tenant-alvo É o dos Tickets — para as
 * Configurações (aprovadores, avisos). Sem isto, um dono de outro tenant, ou um
 * Master com o cookie apontando para outro, salvaria a configuração num tenant
 * que a triagem nunca lê: o botão "salvar" pareceria funcionar.
 */
export async function requireTicketsOwner(): Promise<AdminAccess> {
  const access = await requireTenantAdmin();
  if (access.tenantId !== TICKETS_TENANT_ID) {
    throw new ForbiddenError(SEM_ACESSO);
  }
  await assertTenantMembership(access);
  return access;
}
