import type { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import { provisionFreeOrganization } from "@backend/lib/saas-catalog/repository";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";

import { SignupFlowError } from "./errors";
import { provisionIdempotencyKey, SIGNUP_PRODUCT_KEY } from "./key";
import type { SignupHome } from "./view";

type Tx = Prisma.TransactionClient;

export type ConcludeResult =
  | { kind: "deferred" }
  | {
      kind: "provisioned";
      created: boolean;
      endsAt: string;
      organizationName: string;
    };

export type { SignupHome } from "./view";

/**
 * Adia o 2FA uma vez ou concede o Free. A data e a chave saem do servidor.
 * Sem versão publicada, não cria organização.
 */
export async function completeFreeSignup(input: {
  userId: string;
  action: "defer" | "provision";
  now: Date;
}): Promise<ConcludeResult> {
  return prisma.$transaction((tx) => concludeInTransaction(tx, input));
}

async function concludeInTransaction(
  tx: Tx,
  input: { userId: string; action: "defer" | "provision"; now: Date },
): Promise<ConcludeResult> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId} FOR UPDATE`;
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, emailVerifiedAt: true, twoFactorEnabled: true },
  });
  if (!user) throw new SignupFlowError(404, "Cadastro não encontrado.");
  if (!user.emailVerifiedAt) {
    throw new SignupFlowError(403, "Confirme o e-mail antes de continuar.");
  }
  const draft = await tx.saasSignupDraft.findUnique({
    where: { userId: user.id },
  });
  if (!draft) throw new SignupFlowError(404, "Cadastro não encontrado.");
  if (draft.productKey !== SIGNUP_PRODUCT_KEY) {
    throw new SignupFlowError(403, "Este cadastro não pode continuar.");
  }

  if (input.action === "defer") {
    if (user.twoFactorEnabled) {
      throw new SignupFlowError(
        409,
        "A verificação em duas etapas já está ativa.",
      );
    }
    if (draft.twoFactorDeferredAt) {
      throw new SignupFlowError(409, "O adiamento já foi usado.");
    }
    await tx.saasSignupDraft.update({
      where: { userId: user.id },
      data: { twoFactorDeferredAt: input.now },
    });
    return { kind: "deferred" };
  }

  if (!user.twoFactorEnabled && !draft.twoFactorDeferredAt) {
    throw new SignupFlowError(
      403,
      "Ative a verificação em duas etapas ou adie uma vez antes de criar a organização.",
    );
  }

  const idempotencyKey = provisionIdempotencyKey(user.id, draft.productKey);
  const existing = await tx.saasProvision.findUnique({
    where: { idempotencyKey },
    select: { offerVersionId: true },
  });
  const offerVersionId =
    existing?.offerVersionId ?? (await latestPublishedVersionId(tx));
  if (!offerVersionId) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "não há versão publicada",
    );
  }

  const granted = await provisionFreeOrganization(tx, {
    name: draft.organizationName,
    productKey: SIGNUP_PRODUCT_KEY,
    offerVersionId,
    idempotencyKey,
    now: input.now,
  });
  const promotion = await tx.saasPromotionGrant.findUnique({
    where: { id: granted.promotionId },
    select: { endsAt: true },
  });
  if (!promotion) {
    throw new SaasCatalogError("NOT_FOUND", "promoção da concessão ausente");
  }
  return {
    kind: "provisioned",
    created: granted.created,
    endsAt: promotion.endsAt.toISOString(),
    organizationName: draft.organizationName,
  };
}

async function latestPublishedVersionId(tx: Tx): Promise<string | null> {
  const product = await tx.saasProduct.findUnique({
    where: { key: SIGNUP_PRODUCT_KEY },
    select: { id: true },
  });
  if (!product) return null;
  const version = await tx.saasOfferVersion.findFirst({
    where: {
      productId: product.id,
      limitsApproved: true,
      publishedAt: { not: null },
    },
    orderBy: { versionNumber: "desc" },
    select: { id: true },
  });
  return version?.id ?? null;
}

/** Leitura do próprio usuário. Não devolve cota, preço nem id de organização. */
export async function loadSignupHome(
  userId: string,
  now = new Date(),
): Promise<SignupHome | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      emailVerifiedAt: true,
      twoFactorEnabled: true,
      twoFactorBackupCodes: true,
    },
  });
  const draft = await prisma.saasSignupDraft.findUnique({
    where: { userId },
  });
  if (!user || !draft) return null;

  const provision = await prisma.saasProvision.findUnique({
    where: {
      idempotencyKey: provisionIdempotencyKey(userId, draft.productKey),
    },
    select: { organizationId: true, productId: true },
  });
  let endsAt: string | null = null;
  let promotionApplies = false;
  if (provision) {
    const grant = await prisma.saasPromotionGrant.findUnique({
      where: {
        organizationId_productId: {
          organizationId: provision.organizationId,
          productId: provision.productId,
        },
      },
      select: { startsAt: true, endsAt: true },
    });
    if (grant) {
      endsAt = grant.endsAt.toISOString();
      promotionApplies =
        now.getTime() >= grant.startsAt.getTime() &&
        now.getTime() < grant.endsAt.getTime();
    }
  }

  return {
    organizationName: draft.organizationName,
    productKey: draft.productKey,
    emailVerified: user.emailVerifiedAt != null,
    twoFactorEnabled: user.twoFactorEnabled,
    backupCodesRemaining: user.twoFactorBackupCodes.length,
    deferred: draft.twoFactorDeferredAt != null,
    endsAt,
    promotionApplies,
    services: [],
  };
}
