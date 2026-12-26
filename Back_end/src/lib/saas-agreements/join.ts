/**
 * Adesão do cliente a um convênio (Feature-078). Duas portas, uma regra:
 * - teste grátis: dentro da transação da concessão (`saas-signup/provision`);
 * - checkout: `joinAgreementAtCheckout`, só para o desconto.
 *
 * `prepareJoin` trava a linha do convênio (`FOR UPDATE`): limite de adesões e
 * "uma por OAB/CPF" valem também com pedidos simultâneos. Os índices parciais
 * do banco são a segunda trava. Nada aqui importa módulo da agência: rotas de
 * tenant alcançam este arquivo.
 */

import { Prisma, type PrismaClient } from "@prisma/client";

import { consumeSharedRateLimit } from "../rate-limit-store";
import { resolveHolder } from "../saas-billing/holder";
import { saasTransaction } from "../saas-billing/transaction";
import { trialClaimKeyringFromEnv } from "../saas-signup/trial-claim";
import { AgreementError, type AgreementRefusal } from "./errors";
import {
  checkIdentity,
  type AgreementIdentity,
  type AgreementIdentityInput,
} from "./identity";
import {
  agreementRulesSchema,
  agreementTerms,
  describeDiscount,
  newCustomersOnly,
  parseTerms,
  requirementsOf,
  type AgreementRequirements,
  type AgreementTerms,
} from "./rules";

type Tx = Prisma.TransactionClient;
export type JoinSource = "trial" | "checkout";

const JOIN_MAX = 10;
const JOIN_IP_MAX = 30;
const JOIN_WINDOW_MS = 15 * 60 * 1000;

/** Freio contra adivinhação de OAB: por conta e por IP. */
export async function limitAgreementAttempts(
  userId: string,
  ip: string | null,
): Promise<void> {
  const byUser = await consumeSharedRateLimit(
    `saas-convenio:${userId}`,
    JOIN_MAX,
    JOIN_WINDOW_MS,
  );
  const byIp =
    ip && ip !== "direct" && ip !== "untrusted"
      ? await consumeSharedRateLimit(
          `saas-convenio-ip:${ip}`,
          JOIN_IP_MAX,
          JOIN_WINDOW_MS,
        )
      : { ok: true };
  if (!byUser.ok || !byIp.ok) throw new AgreementError("RATE_LIMITED");
}

interface AgreementWindow {
  status: string;
  validFrom: Date | null;
  validUntil: Date | null;
  usageLimit: number | null;
}

/** Aceita novas adesões agora? PURA. `null` = sim. */
export function agreementRefusal(
  row: AgreementWindow | null,
  used: number,
  now: Date,
): AgreementRefusal | null {
  // Em negociação o convênio ainda não existe para o público.
  if (!row || row.status === "NEGOTIATION") return "NOT_FOUND";
  if (row.status === "ENDED") return "ENDED";
  if (row.status !== "ACTIVE") return "PAUSED";
  if (row.validFrom && row.validFrom > now) return "NOT_STARTED";
  if (row.validUntil && row.validUntil <= now) return "EXPIRED";
  if (row.usageLimit !== null && used >= row.usageLimit) return "LIMIT_REACHED";
  return null;
}

export interface PreparedJoin {
  agreementId: string;
  code: string;
  approvalMode: string;
  terms: AgreementTerms;
  identity: AgreementIdentity;
  newOnly: boolean;
}

/** Valida tudo e trava o convênio. Não grava. Lança `AgreementError`. */
export async function prepareJoin(
  tx: Tx,
  input: {
    code: string;
    productId: string;
    identity: AgreementIdentityInput;
    source: JoinSource;
    now: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<PreparedJoin> {
  await tx.$queryRaw`
    SELECT "id" FROM "SaasPartnerAgreement"
    WHERE "code" = ${input.code} AND "productId" = ${input.productId}
    FOR UPDATE`;
  const row = await tx.saasPartnerAgreement.findFirst({
    where: { code: input.code, productId: input.productId },
  });
  const used = row
    ? await tx.saasPartnerAgreementRedemption.count({
        where: { agreementId: row.id, status: { not: "rejected" } },
      })
    : 0;
  const refusal = agreementRefusal(row, used, input.now);
  if (refusal || !row) throw new AgreementError(refusal ?? "NOT_FOUND");

  const rules = agreementRulesSchema.parse(row.rules);
  const terms = agreementTerms(rules);
  if (input.source === "trial" && terms.trialDays === null) {
    throw new AgreementError("NO_TRIAL");
  }
  if (input.source === "checkout" && !terms.discount) {
    throw new AgreementError("NO_DISCOUNT");
  }
  const identity = checkIdentity(
    requirementsOf(rules),
    input.identity,
    trialClaimKeyringFromEnv(input.env ?? process.env),
  );
  const same: Prisma.SaasPartnerAgreementRedemptionWhereInput[] = [];
  if (identity.oab) same.push({ oabDigest: { in: identity.oab.check } });
  if (identity.cpf) same.push({ cpfDigest: { in: identity.cpf.check } });
  if (same.length > 0) {
    const repeated = await tx.saasPartnerAgreementRedemption.count({
      where: { agreementId: row.id, status: { not: "rejected" }, OR: same },
    });
    if (repeated > 0) throw new AgreementError("ALREADY_USED");
  }
  return {
    agreementId: row.id,
    code: row.code,
    approvalMode: row.approvalMode,
    terms,
    identity,
    newOnly: newCustomersOnly(rules),
  };
}

/** Grava a adesão e o evento, na mesma transação de `prepareJoin`. */
export async function recordJoin(
  tx: Tx,
  prepared: PreparedJoin,
  input: {
    organizationId: string;
    productId: string;
    userId: string;
    source: JoinSource;
    now: Date;
  },
): Promise<{ id: string; status: "pending" | "approved" }> {
  const live = await tx.saasPartnerAgreementRedemption.count({
    where: {
      organizationId: input.organizationId,
      productId: input.productId,
      status: { not: "rejected" },
    },
  });
  if (live > 0) throw new AgreementError("ALREADY_JOINED");
  // `paidAt` fica mesmo após estorno: quem já pagou não é cliente novo.
  if (prepared.newOnly) {
    const paid = await tx.saasCharge.count({
      where: {
        organizationId: input.organizationId,
        paidAt: { not: null },
        subscription: { productId: input.productId },
      },
    });
    if (paid > 0) throw new AgreementError("NEW_ONLY");
  }
  // Sem desconto não há o que aprovar: os dias já foram concedidos.
  const status =
    prepared.approvalMode === "auto" || !prepared.terms.discount
      ? "approved"
      : "pending";
  const row = await tx.saasPartnerAgreementRedemption.create({
    data: {
      agreementId: prepared.agreementId,
      organizationId: input.organizationId,
      productId: input.productId,
      userId: input.userId,
      holderName: prepared.identity.holderName,
      oabUf: prepared.identity.oabUf,
      oabDigest: prepared.identity.oab?.write ?? null,
      cpfDigest: prepared.identity.cpf?.write ?? null,
      keyVersion: prepared.identity.keyVersion,
      terms: prepared.terms as unknown as Prisma.InputJsonValue,
      source: input.source,
      status,
      createdAt: input.now,
    },
    select: { id: true },
  });
  // Trilha imutável, na transação. Sem nome, OAB, CPF ou digest.
  await tx.saasGrantEvent.create({
    data: {
      organizationId: input.organizationId,
      productId: input.productId,
      kind: "agreement_joined",
      payload: {
        redemptionId: row.id,
        agreementId: prepared.agreementId,
        code: prepared.code,
        source: input.source,
        status,
      },
    },
  });
  return { id: row.id, status };
}

// ---------------------------------------------------------------------------
// Leituras para as telas do cliente
// ---------------------------------------------------------------------------

export interface AgreementOffer {
  code: string;
  partnerName: string;
  trialDays: number | null;
  discount: string | null;
  requirements: AgreementRequirements;
  /** O desconto passa por conferência antes de valer. */
  needsApproval: boolean;
  /** Motivo de não aceitar adesão agora; `null` = aceita. */
  unavailable: string | null;
}

/** O que o convênio oferece e o que pede. Sem contagem nem dado interno. */
export async function loadAgreementOffer(
  db: Pick<
    PrismaClient,
    "saasPartnerAgreement" | "saasPartnerAgreementRedemption"
  >,
  code: string,
  productKey: string,
  now: Date,
): Promise<AgreementOffer | null> {
  const row = await db.saasPartnerAgreement.findFirst({
    where: { code, product: { key: productKey } },
  });
  if (!row || row.status === "NEGOTIATION") return null;
  const rules = agreementRulesSchema.parse(row.rules);
  const terms = agreementTerms(rules);
  const used =
    row.usageLimit === null
      ? 0
      : await db.saasPartnerAgreementRedemption.count({
          where: { agreementId: row.id, status: { not: "rejected" } },
        });
  const refusal = agreementRefusal(row, used, now);
  return {
    code: row.code,
    partnerName: row.partnerName,
    trialDays: terms.trialDays,
    discount: describeDiscount(terms),
    requirements: requirementsOf(rules),
    needsApproval:
      terms.discount !== null && row.approvalMode === "discount_after_approval",
    unavailable: refusal ? new AgreementError(refusal).message : null,
  };
}

export interface OrganizationAgreementView {
  code: string;
  partnerName: string;
  /** `ended`: convênio encerrado; `off`: desligado para esta conta. */
  state: "pending" | "active" | "off" | "ended";
  discount: string | null;
}

/** A adesão viva da organização, para a cotação e a tela de contratar. */
export async function loadOrganizationAgreement(
  db: Pick<Tx, "saasPartnerAgreementRedemption">,
  organizationId: string,
  productKey: string,
): Promise<OrganizationAgreementView | null> {
  const row = await db.saasPartnerAgreementRedemption.findFirst({
    where: {
      organizationId,
      product: { key: productKey },
      status: { not: "rejected" },
    },
    select: {
      status: true,
      benefitActive: true,
      terms: true,
      agreement: { select: { code: true, partnerName: true, status: true } },
    },
  });
  if (!row) return null;
  return {
    code: row.agreement.code,
    partnerName: row.agreement.partnerName,
    state:
      row.agreement.status === "ENDED"
        ? "ended"
        : !row.benefitActive
          ? "off"
          : row.status === "pending"
            ? "pending"
            : "active",
    discount: describeDiscount(parseTerms(row.terms)),
  };
}

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------

export async function joinAgreementAtCheckout(
  db: PrismaClient,
  input: {
    userId: string;
    code: string;
    identity: AgreementIdentityInput;
    productKey: string;
    ip: string | null;
    now: Date;
  },
): Promise<OrganizationAgreementView> {
  const holder = await resolveHolder(input.userId, { requireTwoFactor: false });
  await limitAgreementAttempts(input.userId, input.ip);
  try {
    await saasTransaction(db, async (tx) => {
      const binding = await tx.saasOrganizationProduct.findFirst({
        where: {
          organizationId: holder.organizationId,
          product: { key: input.productKey },
        },
        select: { productId: true },
      });
      if (!binding) throw new AgreementError("NOT_FOUND");
      // Duplo clique: a mesma adesão devolve o que já existe.
      const same = await tx.saasPartnerAgreementRedemption.findFirst({
        where: {
          organizationId: holder.organizationId,
          productId: binding.productId,
          status: { not: "rejected" },
          agreement: { code: input.code },
        },
        select: { id: true },
      });
      if (same) return;
      const prepared = await prepareJoin(tx, {
        code: input.code,
        productId: binding.productId,
        identity: input.identity,
        source: "checkout",
        now: input.now,
      });
      await recordJoin(tx, prepared, {
        organizationId: holder.organizationId,
        productId: binding.productId,
        userId: input.userId,
        source: "checkout",
        now: input.now,
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AgreementError("ALREADY_USED");
    }
    throw error;
  }
  const view = await loadOrganizationAgreement(
    db,
    holder.organizationId,
    input.productKey,
  );
  if (!view) throw new AgreementError("UNAVAILABLE");
  return view;
}
