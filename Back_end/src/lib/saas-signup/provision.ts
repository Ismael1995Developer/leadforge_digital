import type { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import { provisionFreeOrganization } from "@backend/lib/saas-catalog/repository";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  grantableTrialDays,
  versionTrialDays,
} from "@backend/lib/saas-catalog/trial-policy";
import { AgreementError } from "@backend/lib/saas-agreements/errors";
import type { AgreementIdentityInput } from "@backend/lib/saas-agreements/identity";
import {
  prepareJoin,
  recordJoin,
  type PreparedJoin,
} from "@backend/lib/saas-agreements/join";

import { SignupFlowError } from "./errors";
import {
  LEGISPRO_TRIAL_ALREADY_USED_MESSAGE,
  TrialUnavailableError,
  trialClaimGateForUser,
  trialDecision,
  type TrialClaimGate,
} from "./trial-claim-store";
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

/** Feature-078: convênio pedido no teste. Só vale em `provision_trial`. */
export interface TrialAgreementRequest {
  code: string;
  identity: AgreementIdentityInput;
}

/**
 * Adia o 2FA uma vez ou concede o Free. A data e a chave saem do servidor.
 * Sem versão publicada, não cria organização.
 */
export async function completeFreeSignup(input: {
  userId: string;
  action: "defer" | "provision" | "provision_checkout" | "provision_trial";
  now: Date;
  agreement?: TrialAgreementRequest | null;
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
    action: "defer" | "provision" | "provision_checkout" | "provision_trial";
    now: Date;
    agreement?: TrialAgreementRequest | null;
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

  // Feature-074.3: o teste só nasce de um rascunho que o servidor marcou
  // como teste (a política confirmou no cadastro). Compra não vira teste por
  // pedido do navegador, e o teste não passa pelo caminho de compra.
  if (input.action === "provision_trial") {
    if (!isLegisproProduct(productKey) || draft.intent !== "trial") {
      throw new SignupFlowError(403, "Este cadastro não pode continuar.");
    }
  } else if (draft.intent === "trial" && isLegisproProduct(productKey)) {
    // "Assinar" é escolha explícita da pessoa (checkout com plano): o
    // rascunho passa a ser de compra, sem teste concedido por este caminho
    // se a política estiver desligada. O caminho genérico não decide por ela.
    if (input.action !== "provision_checkout") {
      throw new SignupFlowError(
        409,
        "Este cadastro é de teste grátis. Continue pelo teste ou escolha um plano para assinar.",
      );
    }
    await tx.saasSignupDraft.update({
      where: { userId: user.id },
      data: { intent: "purchase" },
    });
  }

  // Feature-036: no checkout do LegisPro o 2FA não para a primeira compra
  // (decisão do dono). O adiamento fica registrado; o convite aparece depois
  // do pagamento. Só o rascunho do LegisPro usa este caminho. O teste
  // (074.3) segue a mesma regra: o convite do 2FA aparece no painel.
  if (
    (input.action === "provision_checkout" ||
      input.action === "provision_trial") &&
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
  // Feature-076.3: quem recebe o teste é a pessoa (e-mail canônico e
  // identidades vinculadas), conferida e gravada na transação da concessão.
  // Replay (já provisionado): nada novo é concedido e o registro não é lido.
  const trialClaims: TrialClaimGate = existing
    ? { mode: "unavailable", reason: "unconfigured" }
    : await trialClaimGateForUser(tx, user.id);

  // Feature-074.3: confere a política de novo, na hora da concessão. Mudou
  // desde o cadastro (desligada)? Nada é criado e a tela explica. Quem já foi
  // provisionado só recebe de volta o que tem (idempotência abaixo).
  let join: { prepared: PreparedJoin; productId: string } | null = null;
  if (input.action === "provision_trial" && !existing) {
    const product = await tx.saasProduct.findUnique({
      where: { key: productKey },
      select: { id: true },
    });
    const days = product
      ? await grantableTrialDays(tx, {
          productId: product.id,
          offerVersionId,
          now: input.now,
        })
      : 0;
    if (days <= 0) {
      throw new SignupFlowError(
        409,
        "O teste grátis deixou de estar disponível desde o seu cadastro. Nada foi criado nem cobrado. Você pode ver o exemplo de publicação ou assinar.",
      );
    }
    // Feature-076.3: a mesma pessoa não recebe o teste de novo (outro e-mail
    // com `+tag`, pontos do Gmail, Google ou Microsoft); sem segredo ou sem
    // backfill, o teste fica indisponível (mensagem neutra). Nada é criado e o
    // rascunho continua de teste; a tela oferece os planos. O lock do produto
    // fica até o commit.
    const decision = product
      ? await trialDecision(tx, product.id, trialClaims, input.now)
      : "unavailable";
    if (decision === "already_used") {
      throw new SignupFlowError(409, LEGISPRO_TRIAL_ALREADY_USED_MESSAGE);
    }
    if (decision === "unavailable") throw new TrialUnavailableError();
    // Feature-078: convênio inválido não cria nada (a concessão é imutável:
    // quem errou um dado não pode ficar preso ao teste padrão). A tela deixa
    // corrigir ou seguir sem convênio.
    if (input.agreement && product) {
      const prepared = await prepareJoin(tx, {
        code: input.agreement.code,
        productId: product.id,
        identity: input.agreement.identity,
        source: "trial",
        now: input.now,
      });
      if (
        (prepared.terms.trialDays ?? 0) >
        (await versionTrialDays(tx, offerVersionId))
      ) {
        throw new AgreementError("TRIAL_CEILING");
      }
      join = { prepared, productId: product.id };
    }
  }

  const granted = await provisionFreeOrganization(tx, {
    name: draft.organizationName,
    productKey,
    offerVersionId,
    idempotencyKey,
    now: input.now,
    trialClaims,
    ...(join
      ? { agreementTrialDays: join.prepared.terms.trialDays ?? undefined }
      : {}),
  });
  if (join && granted.created) {
    await recordJoin(tx, join.prepared, {
      organizationId: granted.organizationId,
      productId: join.productId,
      userId: user.id,
      source: "trial",
      now: input.now,
    });
  }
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

/** Intenção do rascunho; valor desconhecido vale como compra (o de sempre). */
function signupIntentOf(value: string | null): "trial" | "purchase" | null {
  return value === "trial" || value === "purchase" ? value : null;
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
    intent: signupIntentOf(draft.intent),
    services: [],
  };
}
