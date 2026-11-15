/**
 * Confirmação de posse do e-mail por CÓDIGO de 6 dígitos (Feature-026.2).
 *
 * Complementa o link de `email-verification.ts` (o e-mail leva os dois): quem
 * confirma por um, confirma pelo outro. Regras:
 * - código aleatório (`crypto.randomInt`); no banco fica só o HMAC-SHA256
 *   (AUTH_SECRET + id do usuário), comparado em tempo constante;
 * - vale 15 min, uso único; 5 erros invalidam; no máximo 3 emissões por hora;
 *   emitir um novo invalida os anteriores;
 * - a resposta de quem tenta nunca revela se a conta existe.
 * Confirmar não cria organização, promoção, fatura nem tenant — só marca a posse
 * do e-mail e cria o cliente no CRM da agência (ver `saas-signup/agency-client`).
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

import { prisma } from "@backend/lib/prisma";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { ensureAgencyClientFromSignup } from "@backend/lib/saas-signup/agency-client";

export const CODE_TTL_MS = 15 * 60 * 1000;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_MAX_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET ausente.");
  return value;
}

export function hashVerificationCode(code: string, userId: string): string {
  return createHmac("sha256", `${secret()}:${userId}`)
    .update(code)
    .digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function generateVerificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * Emite um código novo (invalida os anteriores). `null` quando o limite por hora
 * foi atingido — quem chama responde igual, sem revelar o motivo.
 */
export async function createEmailVerificationCode(
  userId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const recent = await prisma.emailVerificationCode.count({
    where: { userId, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
  });
  if (recent >= CODE_MAX_PER_HOUR) return null;
  const code = generateVerificationCode();
  await prisma.$transaction(async (tx) => {
    await tx.emailVerificationCode.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    });
    await tx.emailVerificationCode.create({
      data: {
        userId,
        codeHash: hashVerificationCode(code, userId),
        expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      },
    });
  });
  return code;
}

/**
 * Confere o código de um e-mail. Qualquer falha (conta inexistente, já
 * confirmada, código errado, vencido, usado ou com tentativas esgotadas) devolve
 * `false`.
 */
export async function consumeEmailVerificationCode(
  rawEmail: string,
  code: string,
  now: Date = new Date(),
): Promise<boolean> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !/^\d{6}$/.test(code.trim())) return false;
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (!user) return false;
  return consumeEmailVerificationCodeForUser(user.id, code, now);
}

/** Mesma conferência, pelo usuário já identificado (cookie de cadastro pendente, 033.C1). */
export async function consumeEmailVerificationCodeForUser(
  userId: string,
  code: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!/^\d{6}$/.test(code.trim())) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, emailVerifiedAt: true },
  });
  if (!user || user.emailVerifiedAt) return false;

  const record = await prisma.emailVerificationCode.findFirst({
    where: { userId: user.id, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
  });
  if (!record || record.attempts >= CODE_MAX_ATTEMPTS) return false;

  if (
    !safeEqualHex(record.codeHash, hashVerificationCode(code.trim(), user.id))
  ) {
    const attempts = record.attempts + 1;
    await prisma.emailVerificationCode.update({
      where: { id: record.id },
      data: {
        attempts,
        ...(attempts >= CODE_MAX_ATTEMPTS ? { usedAt: now } : {}),
      },
    });
    return false;
  }

  // Uso único mesmo com duas confirmações simultâneas.
  const claimed = await prisma.emailVerificationCode.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return false;

  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: now },
  });
  // Os links pendentes deixam de valer (a posse já foi provada).
  await prisma.emailVerificationToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: now },
  });
  const membership = await prisma.tenantMembership.findFirst({
    where: { userId: user.id, active: true },
    select: { tenantId: true },
  });
  if (membership) {
    await recordActivity({
      tenantId: membership.tenantId,
      userId: user.id,
      type: "EMAIL_VERIFIED",
      module: "acesso",
      entity: "User",
      entityId: user.id,
    });
  }
  // Cliente no CRM da agência a partir dos dados do cadastro. Efeito
  // secundário: nunca derruba a confirmação.
  await ensureAgencyClientFromSignup(user.id).catch(() => undefined);
  return true;
}
