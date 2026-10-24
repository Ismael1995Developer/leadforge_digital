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
  await prisma.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TTL_MS),
    },
  });
  return token;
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
  const claimed = await prisma.passwordResetToken.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) return null;
  return record.userId;
}
