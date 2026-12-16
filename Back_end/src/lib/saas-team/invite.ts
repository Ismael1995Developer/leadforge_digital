/**
 * Convite de membro da equipe do cliente SaaS (Feature-021.1).
 *
 * Reusa o padrão do convite do Hub (token aleatório de 256 bits, só o hash no
 * banco, expiração de 72 h, uso único). Diferenças deliberadas:
 *  - o assento (`users.add`) é consumido ao ACEITAR, dentro do `withQuota`, não
 *    ao convidar: convite pendente não ocupa vaga;
 *  - o aceite cria a conta (nome + senha escolhidos pelo convidado) e o vínculo
 *    na mesma transação, com o papel gravado no convite;
 *  - convidar de novo o mesmo e-mail revoga o convite aberto e emite outro
 *    (reenvio idempotente: nunca há dois convites abertos para o mesmo e-mail).
 *
 * Nada aqui envia e-mail: quem chama manda o link depois do commit.
 */

import crypto from "crypto";
import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
} from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { SAAS_SPACE } from "@backend/lib/spaces/config";
import { INVITE_TTL_MS, hashInviteToken } from "@backend/lib/client-hub/invite";
import { countTenantSeats } from "@backend/lib/saas-quota/seats";
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { canInviteRole, type InvitableRole, type TeamRole } from "./roles";
import {
  ADULT_AGE,
  ageOn,
  birthDateToDbValue,
  civilToday,
  type BirthDate,
  UNDERAGE_MESSAGE,
} from "@backend/lib/saas-signup/age";
import { ADULT_DECLARATION_VERSION } from "@backend/lib/saas-signup/terms";

type Tx = Prisma.TransactionClient;

/** Mensagem única para convite inexistente, vencido, usado ou revogado. */
export const INVITE_INVALID_MESSAGE =
  "Este convite é inválido ou já venceu. Peça um novo ao responsável pela conta.";

export interface MemberInviteDTO {
  id: string;
  email: string;
  role: InvitableRole;
  expiresAt: string;
  createdAt: string;
}

function toRole(value: string): InvitableRole {
  return value === "manager" ? "manager" : "member";
}

async function lockInvite(tx: Tx, tenantId: string, email: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-invite:${tenantId}:${email}`})::bigint)`;
}

export async function createMemberInvite(input: {
  tenantId: string;
  actorId: string;
  actorRole: TeamRole;
  email: string;
  role: InvitableRole;
  now?: Date;
}): Promise<{ invite: MemberInviteDTO; token: string }> {
  if (!canInviteRole(input.actorRole, input.role)) {
    throw new ForbiddenError("Você não pode convidar alguém com este papel.");
  }
  const email = input.email.trim().toLowerCase();
  const now = input.now ?? new Date();
  const token = crypto.randomBytes(32).toString("base64url");

  const created = await prisma.$transaction(async (tx) => {
    await lockInvite(tx, input.tenantId, email);
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new ConflictError("Já existe uma conta com este e-mail.");
    }
    // Reenvio: o convite aberto anterior deixa de valer.
    await tx.saasMemberInvite.updateMany({
      where: {
        tenantId: input.tenantId,
        email,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    return tx.saasMemberInvite.create({
      data: {
        tenantId: input.tenantId,
        email,
        role: input.role,
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        createdById: input.actorId,
      },
    });
  });
  return {
    token,
    invite: {
      id: created.id,
      email,
      role: input.role,
      expiresAt: created.expiresAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    },
  };
}

/** Convites abertos (não aceitos, não revogados, não vencidos) do tenant. */
export async function listOpenInvites(
  tenantId: string,
  now: Date = new Date(),
): Promise<MemberInviteDTO[]> {
  const rows = await prisma.saasMemberInvite.findMany({
    where: {
      tenantId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: toRole(r.role),
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Revoga um convite do PRÓPRIO tenant. Idempotente; id de outro tenant = 400 igual. */
export async function revokeMemberInvite(input: {
  tenantId: string;
  actorRole: TeamRole;
  inviteId: string;
  now?: Date;
}): Promise<void> {
  const invite = await prisma.saasMemberInvite.findFirst({
    where: { id: input.inviteId, tenantId: input.tenantId },
    select: { id: true, role: true },
  });
  if (!invite) throw new BadRequestError("Convite não encontrado.");
  if (!canInviteRole(input.actorRole, toRole(invite.role))) {
    throw new ForbiddenError("Você não pode revogar este convite.");
  }
  await prisma.saasMemberInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, revokedAt: null },
    data: { revokedAt: input.now ?? new Date() },
  });
}

async function findUsable(token: string, now: Date) {
  const invite = await prisma.saasMemberInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: { tenant: { select: { active: true, name: true } } },
  });
  if (
    !invite ||
    invite.acceptedAt ||
    invite.revokedAt ||
    invite.expiresAt.getTime() <= now.getTime() ||
    !invite.tenant.active
  ) {
    return null;
  }
  return invite;
}

/**
 * Feature-074: a data de nascimento é opcional só quando a organização do
 * convite tem SOMENTE o LegisPro (`erp_juridico`). Flow, painel da agência e
 * organização mista continuam exigindo. Sem organização: exige.
 */
export async function inviteBirthDateOptional(
  tenantId: string,
  db: Pick<typeof prisma, "saasOrganization"> = prisma,
): Promise<boolean> {
  const org = await db.saasOrganization.findUnique({
    where: { tenantId },
    select: { products: { select: { product: { select: { key: true } } } } },
  });
  const keys = org?.products.map((p) => p.product.key) ?? [];
  return keys.length > 0 && keys.every((key) => key === "erp_juridico");
}

/** O que a página pública mostra. Nada além do necessário. */
export async function previewMemberInvite(
  token: string,
  now: Date = new Date(),
): Promise<{
  organizationName: string;
  email: string;
  role: InvitableRole;
  /** Feature-074: `optional` só em organização só do LegisPro. */
  birthDate: "required" | "optional";
}> {
  const invite = await findUsable(token, now);
  if (!invite) throw new BadRequestError(INVITE_INVALID_MESSAGE);
  return {
    organizationName: invite.tenant.name,
    email: invite.email,
    role: toRole(invite.role),
    birthDate: (await inviteBirthDateOptional(invite.tenantId))
      ? "optional"
      : "required",
  };
}

export async function acceptMemberInvite(input: {
  token: string;
  name: string;
  password: string;
  /**
   * Feature-049: declaração de maioridade conferida na borda; obrigatória em
   * todo aceite. Feature-074: a data pode faltar (`null`) só em organização
   * só do LegisPro — conferido aqui, não na tela.
   */
  adult: { birthDate: BirthDate | null };
  now?: Date;
}): Promise<{ email: string }> {
  const now = input.now ?? new Date();
  // Defesa em profundidade: nenhum chamador cria conta de menor de 18.
  if (
    input.adult.birthDate &&
    ageOn(input.adult.birthDate, civilToday(now)) < ADULT_AGE
  ) {
    throw new BadRequestError(UNDERAGE_MESSAGE);
  }
  const invite = await findUsable(input.token, now);
  if (!invite) throw new BadRequestError(INVITE_INVALID_MESSAGE);
  if (
    !input.adult.birthDate &&
    !(await inviteBirthDateOptional(invite.tenantId))
  ) {
    throw new BadRequestError("Informe a data de nascimento.");
  }
  const birthDate = input.adult.birthDate;
  const passwordHash = await bcrypt.hash(input.password, 10);

  // Aqui não há sessão: o escopo é o do tenant do convite (já provado pelo
  // token). `userId` não decide nada no `withQuota`.
  await withQuota({
    scope: {
      userId: invite.createdById ?? "invite",
      tenantId: invite.tenantId,
      space: SAAS_SPACE,
    },
    operation: "users.add",
    measure: (tx) => countTenantSeats(tx, invite.tenantId),
    write: async (tx) => {
      await lockInvite(tx, invite.tenantId, invite.email);
      // Uso único: só um aceite concorrente passa deste ponto.
      const claimed = await tx.saasMemberInvite.updateMany({
        where: {
          id: invite.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestError(INVITE_INVALID_MESSAGE);
      }
      if (
        await tx.user.findUnique({
          where: { email: invite.email },
          select: { id: true },
        })
      ) {
        throw new ConflictError("Já existe uma conta com este e-mail.");
      }
      const user = await tx.user.create({
        data: {
          name: input.name,
          email: invite.email,
          password: passwordHash,
          kind: "HUMAN",
          role: "colaborador",
          spaces: [SAAS_SPACE],
          whatsappSpaces: [],
          emailNotifications: [],
          active: true,
          // O convite chegou ao e-mail: posse comprovada.
          emailVerifiedAt: now,
          // Feature-074: sem data, só a declaração; nada presume a idade.
          birthDate: birthDate ? birthDateToDbValue(birthDate) : null,
          adultDeclaredAt: now,
          adultDeclarationVersion: ADULT_DECLARATION_VERSION,
        },
      });
      await tx.tenantMembership.create({
        data: {
          tenantId: invite.tenantId,
          userId: user.id,
          role: toRole(invite.role),
          active: true,
        },
      });
      await tx.saasMemberInvite.update({
        where: { id: invite.id },
        data: { acceptedById: user.id },
      });
    },
  });
  return { email: invite.email };
}
