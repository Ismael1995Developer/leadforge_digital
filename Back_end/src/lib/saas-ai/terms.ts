/**
 * Aceite dos termos de IA pelo titular (Feature-027.4/027.5).
 *
 * Sem aceite da versão vigente, a organização não usa IA (o gateway recusa).
 * Mudou o texto de forma relevante → nova versão → novo aceite. O texto em si
 * está em `terms-text.ts` (puro, a tela importa).
 */
import { prisma } from "@backend/lib/prisma";
import { resolveHolder } from "@backend/lib/saas-billing/holder";
import { AI_TERMS_VERSION } from "./terms-text";

export interface AiTermsStatus {
  version: string;
  accepted: boolean;
  acceptedAt: string | null;
}

export async function aiTermsAccepted(
  organizationId: string,
): Promise<boolean> {
  const row = await prisma.saasAiTermsAcceptance.findUnique({
    where: {
      organizationId_termsVersion: {
        organizationId,
        termsVersion: AI_TERMS_VERSION,
      },
    },
    select: { id: true },
  });
  return Boolean(row);
}

export async function getAiTermsStatus(userId: string): Promise<AiTermsStatus> {
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const row = await prisma.saasAiTermsAcceptance.findUnique({
    where: {
      organizationId_termsVersion: {
        organizationId: holder.organizationId,
        termsVersion: AI_TERMS_VERSION,
      },
    },
  });
  return {
    version: AI_TERMS_VERSION,
    accepted: Boolean(row),
    acceptedAt: row?.acceptedAt.toISOString() ?? null,
  };
}

/** Titular com 2FA aceita a versão vigente. Idempotente. */
export async function acceptAiTerms(
  userId: string,
  context: { now: Date },
): Promise<AiTermsStatus> {
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  const row = await prisma.saasAiTermsAcceptance.upsert({
    where: {
      organizationId_termsVersion: {
        organizationId: holder.organizationId,
        termsVersion: AI_TERMS_VERSION,
      },
    },
    update: {},
    create: {
      organizationId: holder.organizationId,
      termsVersion: AI_TERMS_VERSION,
      acceptedByUserId: holder.userId,
      acceptedAt: context.now,
    },
  });
  return {
    version: AI_TERMS_VERSION,
    accepted: true,
    acceptedAt: row.acceptedAt.toISOString(),
  };
}
