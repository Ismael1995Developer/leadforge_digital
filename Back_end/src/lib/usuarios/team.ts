/**
 * Equipe de um tenant — Feature-017.3d.
 *
 * - `listTeam`: quem pode ser responsável no espaço ativo. Antes listava todo
 *   usuário ativo da instalação (vazamento entre tenants: a agência via
 *   membros de organizações SaaS e vice-versa). Agora exige vínculo ATIVO com o
 *   tenant corrente.
 * - Membros da organização SaaS (D35/D39): o titular cria contas direto, sem
 *   convite; a conta nasce `colaborador`, humana, só no `SAAS_SPACE`, com
 *   vínculo `member`. Nunca `admin`, nunca IA, nunca chave de API.
 * - Assentos (`users`, D35): contados em `lib/saas-quota/seats.ts`.
 */

import type { Prisma } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import {
  canToggleMember,
  parseTeamRole,
  type TeamRole,
} from "@backend/lib/saas-team/roles";
import { SAAS_SPACE, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import type { UserKind } from "./types";
import { createUserInTx } from "./create-user";

type Db = Prisma.TransactionClient | typeof prisma;

/** Responsáveis possíveis no espaço ativo: só quem é do tenant corrente. */
export async function listTeam(): Promise<
  { id: string; name: string; kind: UserKind }[]
> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  return prisma.user.findMany({
    where: {
      active: true,
      OR: [{ role: "admin" }, { spaces: { has: space } }],
      tenantMemberships: { some: { tenantId, active: true } },
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, kind: true },
  });
}

export interface TenantMemberDTO {
  id: string;
  name: string;
  email: string;
  active: boolean;
  owner: boolean;
  /** Papel do vínculo: `owner`, `manager` (administrador) ou `member`. */
  role: "owner" | "manager" | "member";
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
}

/** Membros do tenant, para a tela de equipe do titular. Sem senha nem chave. */
export async function listTenantMembers(
  tenantId: string,
): Promise<TenantMemberDTO[]> {
  const rows = await prisma.tenantMembership.findMany({
    where: {
      tenantId,
      active: true,
      user: { kind: "HUMAN", isMasterAdmin: false },
    },
    orderBy: { user: { name: "asc" } },
    select: {
      role: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
          twoFactorEnabled: true,
          lastLoginAt: true,
        },
      },
    },
  });
  return rows.map((r) => ({
    id: r.user.id,
    name: r.user.name,
    email: r.user.email,
    active: r.user.active,
    owner: r.role === "owner",
    role: r.role === "owner" || r.role === "manager" ? r.role : "member",
    twoFactorEnabled: r.user.twoFactorEnabled,
    lastLoginAt: r.user.lastLoginAt ? r.user.lastLoginAt.toISOString() : null,
  }));
}

/** O titular cria a conta de um membro (D39). Papel e espaço decididos aqui. */
export async function createTenantMember(
  tx: Prisma.TransactionClient,
  tenantId: string,
  input: { name: string; email: string; password: string },
) {
  const spaces: SpaceId[] = [SAAS_SPACE];
  return createUserInTx(
    tx,
    {
      name: input.name,
      email: input.email,
      password: input.password,
      kind: "HUMAN",
      role: "colaborador",
      spaces,
      whatsappSpaces: [],
      emailNotifications: [],
      active: true,
    },
    { tenantId },
  );
}

/** Membro do tenant (vínculo ativo, humano, não Master) ou 404. */
async function memberOf(db: Db, tenantId: string, userId: string) {
  const m = await db.tenantMembership.findFirst({
    where: {
      tenantId,
      userId,
      active: true,
      user: { kind: "HUMAN", isMasterAdmin: false },
    },
    select: { role: true, user: { select: { id: true, active: true } } },
  });
  if (!m) throw new NotFoundError("Membro não encontrado");
  return m;
}

/**
 * Liga ou desliga a conta de um membro. Desligar não apaga nada (soft): a
 * conta só deixa de entrar. O titular não desliga a si mesmo nem outro titular.
 */
export async function setTenantMemberActive(
  tenantId: string,
  actorId: string,
  userId: string,
  active: boolean,
  db: Db = prisma,
  actorRole: TeamRole = "owner",
): Promise<void> {
  const m = await memberOf(db, tenantId, userId);
  if (!canToggleMember(actorRole, parseTeamRole(m.role))) {
    throw new BadRequestError("Você não pode alterar esta conta.");
  }
  if (userId === actorId) {
    throw new BadRequestError("Você não pode desligar a própria conta.");
  }
  if (m.role === "owner") {
    throw new BadRequestError(
      "O titular da conta não pode ser desligado aqui.",
    );
  }
  if (m.user.active === active) return;
  await db.user.update({ where: { id: userId }, data: { active } });
}

/** O membro está desligado e vai ser religado (consome assento). */
export async function isMemberReactivation(
  tenantId: string,
  userId: string,
  active: boolean,
): Promise<boolean> {
  if (!active) return false;
  const m = await prisma.tenantMembership.findFirst({
    where: { tenantId, userId, active: true },
    select: { user: { select: { active: true } } },
  });
  return Boolean(m && !m.user.active);
}
