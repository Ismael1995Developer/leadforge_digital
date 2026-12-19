/**
 * Tokens de redefinição de senha (Fase 2 — login seguro).
 * O token real (na URL do e-mail) NUNCA é salvo: guardamos só o SHA-256.
 */

import crypto from "crypto";
import { prisma } from "@backend/lib/prisma";

const TTL_MS = 60 * 60 * 1000; // 1 hora

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Cria um token de reset para o usuário e retorna o valor cru (p/ o e-mail). */
export async function createResetToken(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // O lock serializa dois pedidos do mesmo usuário. Sem ele, os dois
    // updateMany rodam antes dos inserts e sobram dois links válidos.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    await tx.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    });
    await tx.passwordResetToken.create({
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
 * Feature-076.6: só confere o token, sem gastar. A rota de redefinição usa
 * antes de pedir o 2FA: um código errado não queima o link do e-mail.
 */
export async function peekResetToken(token: string): Promise<string | null> {
  if (!token) return null;
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { userId: true, usedAt: true, expiresAt: true },
  });
  if (!record || record.usedAt || record.expiresAt <= new Date()) return null;
  return record.userId;
}

/**
 * Valida e consome um token. Retorna o userId se válido (não expirado, não
 * usado) e marca como usado; senão, null.
 */
export async function consumeResetToken(token: string): Promise<string | null> {
  if (!token) return null;
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!record) return null;
  if (record.usedAt) return null;
  if (record.expiresAt < new Date()) return null;

  // Compare-and-swap: duas requisições com o mesmo link não consomem o token
  // as duas — só quem marcar `usedAt` primeiro segue.
  const now = new Date();
  const claimed = await prisma.passwordResetToken.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;
  return record.userId;
}
