/**
 * Escopo de tenant da gestão de usuários — quem pede, e QUEM pode ser alvo.
 *
 * O defeito que isto fecha (auditoria F11): as rotas de usuário provavam que
 * quem PEDE é dono ou Master, e depois agiam sobre qualquer `id`. Com um
 * segundo tenant, o dono de B trocava a senha, apagava, desligava o 2FA e lia o
 * salário de quem é de A. Ser dono NO SEU tenant não dá poder sobre um usuário
 * de OUTRO — e nem `id`, corpo, cookie ou papel global provam isso sozinhos.
 *
 * Duas provas, sempre feitas no servidor e no banco:
 *
 * 1. O ator: o tenant sai do contexto autenticado (`requireTenantAdmin` /
 *    `getAdminAccess`, em que o cookie só escolhe o alvo do Master, já
 *    conferido) e é PROVADO por `assertTenantMembership`. Nada de padrão.
 * 2. O alvo: membro ATIVO desse mesmo tenant. Quem não é — de outro tenant,
 *    legado sem nenhum vínculo, ou com o vínculo revogado — responde 404,
 *    igual a um id que não existe: 403 confirmaria que a conta existe em
 *    algum lugar. Legado nunca ganha tenant por suposição: fica sem gestão até
 *    o backfill (M1) lhe dar um vínculo.
 *
 * CONTA LEGADA (nunca teve nenhuma linha de vínculo): não é atribuída a tenant
 * por suposição — e também não some. No tenant PADRÃO da instalação, a mesma
 * exceção estreita de `notificacoes/tenant.ts` a mantém VISÍVEL e utilizável
 * para leitura (lista, jornada), porque sempre operou ali. As operações
 * sensíveis (senha, e-mail, papel, apagar, 2FA, salário) ficam NEGADAS com 403:
 * a titularidade não está provada. Em qualquer outro tenant ela nem existe (404).
 * O vínculo definitivo é o backfill, projeto futuro (docs/architecture.md).
 *
 * E uma regra para ESCREVER (`assertCanManage`): a conta tem que pertencer só a
 * este tenant, e não ser Master — salvo se o ator for Master. Motivo:
 * `User.password`, `role` e `spaces` valem em TODOS os tenants da pessoa. Se o
 * dono de A pudesse trocar a senha de quem também é membro de B, entraria em B
 * por essa conta.
 */

import type { Prisma, PrismaClient, User } from "@prisma/client";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { assertTenantMembership } from "@backend/lib/tenant/assert-membership";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import {
  getAdminAccess,
  requireTenantAdmin,
  type AdminAccess,
} from "@backend/lib/tenant/ownership";

/** O que as operações precisam saber de quem pede. */
export interface UserScope {
  /** Tenant PROVADO no banco — nunca um padrão. */
  tenantId: string;
  actorId: string;
  /** Vem do banco (`isMasterAdmin`), nunca do token. */
  master: boolean;
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Dono da conta ou Master, com o tenant provado — para ESCREVER (criar, editar,
 * apagar, mexer em 2FA e ler dado sensível).
 */
export async function requireOwnerScope(): Promise<UserScope> {
  const access = await requireTenantAdmin();
  const tenantId = await assertTenantMembership(access);
  return { tenantId, actorId: access.user.id, master: access.master };
}

/**
 * Administrador do painel (papel global) com vínculo provado no tenant — para
 * LER a equipe do próprio tenant. Não exige ser dono: quem filtra jornada e
 * relatórios por pessoa é admin operacional, e o guard que já existia era esse.
 */
export async function requireAdminScope(): Promise<UserScope> {
  const user = await requireAdmin();
  const access = await getAdminAccess();
  if (!access) throw new UnauthorizedError();
  const tenantId = await proveAdminTenant(access, user.id);
  return { tenantId, actorId: user.id, master: access.master };
}

/**
 * `assertTenantMembership` para o administrador que só LÊ a equipe. Admin
 * LEGADO (sem nenhuma linha de vínculo) no tenant padrão continua entrando —
 * como sempre entrou —, desde que o tenant exista e esteja ativo. Qualquer
 * outro caso sem vínculo ativo segue recusado.
 */
async function proveAdminTenant(
  access: AdminAccess,
  userId: string,
): Promise<string> {
  try {
    return await assertTenantMembership(access);
  } catch (error) {
    if (!(error instanceof ForbiddenError)) throw error;
    if (access.tenantId !== getDefaultTenantId()) throw error;
    if (!(await isLegacyAccount(userId))) throw error;
    const ativo = await prisma.tenant.findFirst({
      where: { id: access.tenantId, active: true },
      select: { id: true },
    });
    if (!ativo) throw error;
    return ativo.id;
  }
}

/** Conta LEGADA: nenhuma linha de vínculo com tenant nenhum, ativa ou não. */
async function isLegacyAccount(userId: string, db: Db = prisma) {
  return (await db.tenantMembership.count({ where: { userId } })) === 0;
}

export interface TenantUserTarget {
  user: User;
  /** Todos os tenants onde a conta tem vínculo ATIVO (inclui o do ator). */
  activeTenantIds: string[];
}

/**
 * Carrega o alvo SE ele é membro ativo do tenant do ator. Uma consulta só.
 * 404 uniforme para "não existe", "é de outro tenant", "nunca teve vínculo" e
 * "vínculo revogado" — quem chama não distingue os quatro.
 */
export async function loadTenantMember(
  scope: Pick<UserScope, "tenantId">,
  targetId: string,
  db: Db = prisma,
  /**
   * `"read"`: no tenant padrão, a conta LEGADA também é devolvida (operação
   * não sensível, como a jornada). O padrão é negar.
   */
  legacy: "deny" | "read" = "deny",
): Promise<TenantUserTarget> {
  const row = await db.user.findFirst({
    where: {
      id: targetId,
      tenantMemberships: {
        some: { tenantId: scope.tenantId, active: true },
      },
    },
    include: {
      tenantMemberships: {
        where: { active: true },
        select: { tenantId: true },
      },
    },
  });
  if (row) {
    const { tenantMemberships, ...user } = row;
    return { user, activeTenantIds: tenantMemberships.map((m) => m.tenantId) };
  }

  // Não é membro. Legado no tenant padrão é o ÚNICO caso que não é 404.
  if (
    scope.tenantId === getDefaultTenantId() &&
    (await isLegacyAccount(targetId, db))
  ) {
    const user = await db.user.findUnique({ where: { id: targetId } });
    if (user) {
      if (legacy === "read") return { user, activeTenantIds: [] };
      throw new ForbiddenError(
        "Esta conta ainda não tem vínculo comprovado com um tenant. Ela é " +
          "preservada, mas não pode ser alterada até ser vinculada.",
      );
    }
  }
  throw new NotFoundError("Usuário não encontrado");
}

/**
 * Pode o ator ESCREVER nesta conta (ou ler dado sensível dela)? Chamar depois
 * de `loadTenantMember`.
 *
 * Master passa: ele opera a plataforma inteira, e só no tenant-alvo que
 * escolheu (a prova de membro acima continua valendo para ele).
 */
export function assertCanManage(
  scope: Pick<UserScope, "tenantId" | "master">,
  target: TenantUserTarget,
): void {
  if (scope.master) return;
  if (target.user.isMasterAdmin) {
    throw new ForbiddenError("Somente um Master pode alterar outro Master.");
  }
  if (target.activeTenantIds.some((id) => id !== scope.tenantId)) {
    throw new ForbiddenError(
      "Este usuário pertence a mais de um tenant. Somente um Master pode alterá-lo.",
    );
  }
}
