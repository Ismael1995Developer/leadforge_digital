/**
 * Propriedade da conta do tenant e contexto administrativo do Master.
 *
 * O sistema já distinguia dois níveis (`User.role` e `User.isMasterAdmin`).
 * Faltava o terceiro, que o briefing separa explicitamente: **quem é dono da
 * conta** daquele tenant. Ele não foi inventado aqui — `TenantMembership.role`
 * já existe e já está preenchido (`owner`/`member`); o código é que nunca
 * lia. Nada de deduzir dono por e-mail ou por "primeiro usuário criado".
 *
 * Os quatro níveis, do mais amplo ao mais estreito:
 *
 * | Nível | Como é provado | Alcance |
 * |---|---|---|
 * | Master da plataforma | `User.isMasterAdmin` (banco) | todos os tenants |
 * | Dono da conta | `TenantMembership.role = "owner"` ativa | o tenant dele |
 * | Admin operacional | `User.role = "admin"` | o painel, sem Configurações |
 * | Colaborador | `User.role = "colaborador"` | os espaços liberados |
 *
 * Toda prova é LEITURA NO BANCO. O JWT não é autoridade aqui: ele só é
 * repovoado no login, então um privilégio revogado continuaria valendo até o
 * usuário deslogar. E nada vem do navegador — ver `resolveAdminTenantId`.
 */

import { prisma } from "@backend/lib/prisma";
import { readRequestCookie } from "@backend/lib/auth/request-context";
import { ForbiddenError } from "@backend/lib/api";
import {
  isMasterAdmin,
  requireAuth,
  type AuthUser,
} from "@backend/lib/auth-guard";
import { getCurrentTenantId } from "./context";

/** Cookie do tenant que o Master escolheu administrar. */
export const ADMIN_TENANT_COOKIE = "lf_admin_tenant";

/** Dono da conta: membership ativa com papel `owner`, em tenant ativo. */
export async function isTenantOwner(
  userId: string,
  tenantId: string,
): Promise<boolean> {
  const membership = await prisma.tenantMembership.findFirst({
    where: {
      userId,
      tenantId,
      active: true,
      role: "owner",
      tenant: { active: true },
      user: { active: true },
    },
    select: { id: true },
  });
  return Boolean(membership);
}

export interface AdminAccess {
  user: AuthUser;
  /** Tenant sobre o qual esta requisição administrativa age. */
  tenantId: string;
  /** Master da plataforma — enxerga qualquer tenant. */
  master: boolean;
  /** Dono da conta do tenant em questão. */
  owner: boolean;
  /** Master agindo sobre um tenant que não é o dele (§6: precisa ser auditado). */
  crossTenant: boolean;
}

/**
 * Sem lançar — para a UI decidir o que RENDERIZAR. Esconder menu não é
 * controle de acesso: quem protege é `requireTenantAdmin()` no backend.
 */
export async function getAdminAccess(): Promise<AdminAccess | null> {
  const user = await requireAuth().catch(() => null);
  // Agente com chave de API nunca administra nada (ver request-principal).
  if (!user?.id || user.via === "api-key") return null;
  return describeAccess(user);
}

async function describeAccess(user: AuthUser): Promise<AdminAccess> {
  const master = await isMasterAdmin(user.id);
  const homeTenant = await getCurrentTenantId();
  const tenantId = await resolveAdminTenantId(user.id, master, homeTenant);
  const owner = await isTenantOwner(user.id, tenantId);
  return {
    user,
    tenantId,
    master,
    owner,
    crossTenant: master && tenantId !== homeTenant,
  };
}

/**
 * Tenant-alvo de uma ação administrativa.
 *
 * O cookie diz QUAL tenant o Master quer administrar — nunca SE ele é Master
 * (§7). A condição de Master é sempre a leitura do banco feita pelo chamador;
 * para qualquer outro usuário o cookie é simplesmente ignorado, e ele fica no
 * próprio tenant. Um tenant inexistente ou inativo também cai no próprio.
 */
async function resolveAdminTenantId(
  userId: string,
  master: boolean,
  homeTenant: string,
): Promise<string> {
  if (!master) return homeTenant;
  const pedido = (await readRequestCookie(ADMIN_TENANT_COOKIE))?.trim();
  if (!pedido || pedido === homeTenant) return homeTenant;
  const tenant = await prisma.tenant.findFirst({
    where: { id: pedido, active: true },
    select: { id: true },
  });
  return tenant?.id ?? homeTenant;
}

/**
 * Exige dono da conta (ou Master) — é o gate de Configurações e de tudo que
 * ele contém, inclusive por URL direta e chamada de API.
 *
 * Admin operacional NÃO passa: ser administrador do painel não faz ninguém
 * dono da conta. Master passa por decisão explícita do proprietário da
 * plataforma (a LeadForge ainda opera o SaaS inteiro) e porque, sem isso, um
 * Master sem membership ficaria trancado fora da própria tela onde
 * permissões se consertam.
 */
export async function requireTenantAdmin(): Promise<AdminAccess> {
  // `requireAuth` primeiro, de propósito: sem sessão a resposta é 401
  // ("quem é você?"), não 403 ("você não pode") — confundir os dois faria a
  // tela de login virar tela de acesso negado.
  const user = await requireAuth();
  // Agente com chave de API nunca é dono nem Master — mesmo que alguém o
  // vincule como "owner" direto no banco.
  if (user.via === "api-key") throw new ForbiddenError();
  const access = await describeAccess(user);
  if (!access.master && !access.owner) throw new ForbiddenError();
  return access;
}
