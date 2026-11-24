import type { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import { provisionFreeOrganization } from "@backend/lib/saas-catalog/repository";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";

import { SignupFlowError } from "./errors";
import { ensureOrganizationTenant } from "./organization-tenant";
import {
  isSignupProductKey,
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
  isLegisproProduct,
  type SignupProductKey,
} from "./key";
import { syncOrganizationDealSafe } from "@backend/lib/saas-crm/sync";
import { linkAttributionToOrganization } from "@backend/lib/saas-referral/repository";
import { notifyLegisproAfterProvision } from "@backend/lib/saas-legispro-bridge/after-provision";
import { notifySignupCompleted } from "@backend/lib/saas-notifications/events";
import type { SignupHome } from "./view";
import { saasTransaction } from "../saas-billing/transaction";

type Tx = Prisma.TransactionClient;

export type ConcludeResult =
  | { kind: "deferred" }
  | {
      kind: "provisioned";
      /** Produto do cadastro: define o destino depois de criar a organização. */
      productKey: SignupProductKey;
      created: boolean;
      /** Nulo quando o produto estava com o trial desligado. */
      endsAt: string | null;
      organizationName: string;
    };

export type { SignupHome } from "./view";

/**
 * Adia o 2FA uma vez ou concede o Free. A data e a chave saem do servidor.
 * Sem versão publicada, não cria organização.
 */
export async function completeFreeSignup(input: {
  userId: string;
  action: "defer" | "provision" | "provision_checkout";
  now: Date;
}): Promise<ConcludeResult> {
  const result = await saasTransaction(prisma, (tx) =>
    concludeInTransaction(tx, input),
  );
  if (result.kind === "provisioned") {
    // 018.2: o negócio no CRM "SaaS Gestão" nasce DEPOIS do commit, e uma
    // falha dele vira evento na trilha — nunca desfaz nem atrasa a provisão.
    const draft = await prisma.saasSignupDraft.findUnique({
      where: { userId: input.userId },
      select: { productKey: true },
    });
    const provision = await prisma.saasProvision.findUnique({
      where: {
        idempotencyKey: provisionIdempotencyKey(
          input.userId,
          draft?.productKey ?? SIGNUP_PRODUCT_KEY,
        ),
      },
      select: { organizationId: true },
    });
    if (provision) {
      // Feature-038.1: a indicação passa a saber a organização (nunca lança).
      await linkAttributionToOrganization(prisma, {
        userId: input.userId,
        organizationId: provision.organizationId,
      });
      await syncOrganizationDealSafe(provision.organizationId);
      // Feature-035: cliente novo no sino da equipe (uma vez; nunca lança).
      if (result.created) {
        await notifySignupCompleted(prisma, {
          organizationId: provision.organizationId,
          productKey: result.productKey,
        });
      }
      // Legispro: o escritório sai logo, sem esperar o job de 15 min. Depois
      // do commit e sem esperar: falha nunca desfaz a provisão (o cron converge).
      // O Flow não chama a ponte.
      if (isLegisproProduct(result.productKey)) {
        notifyLegisproAfterProvision(provision.organizationId);
      }
    }
  }
  return result;
}

async function concludeInTransaction(
  tx: Tx,
  input: {
    userId: string;
    action: "defer" | "provision" | "provision_checkout";
    now: Date;
  },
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
  // Lista fechada de produtos do cadastro (Feature-032.3): qualquer outro
  // valor no rascunho é recusado, nunca provisionado.
  if (!isSignupProductKey(draft.productKey)) {
    throw new SignupFlowError(403, "Este cadastro não pode continuar.");
  }
  const productKey = draft.productKey;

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

  // Feature-036: no checkout do LegisPro o 2FA não para a primeira compra
  // (decisão do dono). O adiamento fica registrado; o convite aparece depois
  // do pagamento. Só o rascunho do LegisPro usa este caminho.
  if (
    input.action === "provision_checkout" &&
    !user.twoFactorEnabled &&
    !draft.twoFactorDeferredAt
  ) {
    if (!isLegisproProduct(productKey)) {
      throw new SignupFlowError(403, "Este cadastro não pode continuar.");
    }
    await tx.saasSignupDraft.update({
      where: { userId: user.id },
      data: { twoFactorDeferredAt: input.now },
    });
  } else if (!user.twoFactorEnabled && !draft.twoFactorDeferredAt) {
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
  // Quem já foi provisionado mantém a versão de origem. Quem chega agora recebe
  // só a versão LIBERADA para o cadastro; publicar uma versão não a libera.
  const offerVersionId =
    existing?.offerVersionId ??
    (await currentSignupRelease(tx, productKey))?.offerVersionId;
  if (!offerVersionId) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "nenhuma versão liberada para o cadastro",
    );
  }

  const granted = await provisionFreeOrganization(tx, {
    name: draft.organizationName,
    productKey,
    offerVersionId,
    idempotencyKey,
    now: input.now,
  });
  // 017.2 (D33): tenant próprio e vínculo `owner`, na mesma transação. Repetir
  // o POST /concluir completa a organização que ainda não tem tenant.
  await ensureOrganizationTenant(tx, {
    organizationId: granted.organizationId,
    userId: user.id,
    productKey,
  });
  // 033.C1: o rascunho fica marcado como consumido (não apagado: tem os dados do CRM).
  await tx.saasSignupDraft.updateMany({
    where: { userId: user.id, consumedAt: null },
    data: { consumedAt: input.now },
  });
  const promotion = granted.promotionId
    ? await tx.saasPromotionGrant.findUnique({
        where: { id: granted.promotionId },
        select: { endsAt: true },
      })
    : null;
  if (granted.promotionId && !promotion) {
    throw new SaasCatalogError("NOT_FOUND", "promoção da concessão ausente");
  }
  return {
    kind: "provisioned",
    productKey,
    created: granted.created,
    endsAt: promotion?.endsAt.toISOString() ?? null,
    organizationName: draft.organizationName,
  };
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
    provisioned: provision != null,
    endsAt,
    promotionApplies,
    services: [],
  };
}
