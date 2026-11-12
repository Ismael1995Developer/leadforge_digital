/**
 * Confirmação de posse do e-mail por link.
 * O valor cru só sai daqui para o e-mail. O banco guarda o SHA-256.
 * Confirmar não cria organização, promoção, fatura nem tenant.
 */

import crypto from "crypto";
import { prisma } from "@backend/lib/prisma";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { ensureAgencyClientFromSignup } from "@backend/lib/saas-signup/agency-client";

const TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Conta sem data de confirmação não entra no painel. */
export function accountEmailAllowsLogin(user: {
  emailVerifiedAt: Date | null;
}): boolean {
  return user.emailVerifiedAt != null;
}

/** Emite um link novo e invalida os anteriores ainda não usados. */
export async function createEmailVerificationToken(
  userId: string,
): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Sem o lock, duas emissões simultâneas passam do updateMany antes de
    // qualquer insert e deixam dois links válidos.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    await tx.emailVerificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    });
    await tx.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + TTL_MS),
      },
    });
  });
  return token;
}

/**
 * Consome o link e marca a posse. Não grava organização nem promoção.
 * Devolve false se o token não existe, já foi usado ou venceu.
 */
export async function consumeEmailVerificationToken(
  token: string,
): Promise<boolean> {
  if (!token) return false;
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!record) return false;
  if (record.usedAt) return false;
  if (record.expiresAt < new Date()) return false;

  const now = new Date();
  const claimed = await prisma.emailVerificationToken.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return false;

  await prisma.user.update({
    where: { id: record.userId },
    data: { emailVerifiedAt: new Date() },
  });
  // Cliente no CRM da agência a partir dos dados do cadastro (efeito secundário).
  await ensureAgencyClientFromSignup(record.userId).catch(() => undefined);
  const membership = await prisma.tenantMembership.findFirst({
    where: { userId: record.userId, active: true },
    select: { tenantId: true },
  });
  if (membership) {
    await recordActivity({
      tenantId: membership.tenantId,
      userId: record.userId,
      type: "EMAIL_VERIFIED",
      module: "acesso",
      entity: "User",
      entityId: record.userId,
    });
  }
  return true;
}
