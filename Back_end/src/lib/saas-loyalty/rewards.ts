/**
 * Recompensas da fidelidade (Feature-056.2): aprovação depois da carência,
 * crédito (ou assentos), reversão no estorno e expiração do crédito não usado.
 *
 *   ELIGIBLE ──carência vencida, cobrança ainda paga, limite não estourado──▶
 *   APPROVED (+ crédito)         estorno ANTES ▶ CANCELED
 *                                estorno DEPOIS ▶ REVERSED (crédito devolvido até o saldo)
 *                                validade vencida ▶ EXPIRED (o que sobrou do crédito)
 *
 * Tudo que mexe em dinheiro (lançamento no livro e virada de estado) acontece
 * numa só transação, com o marco travado (`FOR UPDATE`) e chave idempotente
 * `loyalty:<id>`: duas rotinas ao mesmo tempo nunca emitem duas vezes.
 * Assentos usam `adminGrantAddon` (idempotente pela mesma chave) ANTES da virada.
 * Só cobrança `paid` conta. Nada aqui altera preço, plano ou contrato.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { adminGrantAddon } from "@backend/lib/saas-catalog/admin-grants";
import { applyCreditEntryInTx } from "@backend/lib/saas-credits/wallet";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { notifyOrganization } from "@backend/lib/saas-client-notifications/notify";
import { SEAT_TARGETS } from "@backend/lib/saas-referral/rewards";
import { commissionOf } from "@backend/lib/saas-referral/code";

type Db = PrismaClient | Prisma.TransactionClient;
const DAY_MS = 24 * 60 * 60 * 1000;

export type LoyaltyApproval = "approved" | "canceled" | "rejected" | "skipped";

export interface LoyaltyChargeFacts {
  status: string;
  amountCents: number;
}
export type LoyaltyChargeLookup = (
  db: Db,
  chargeId: string,
) => Promise<LoyaltyChargeFacts | null>;

const defaultLookup: LoyaltyChargeLookup = (db, chargeId) =>
  db.saasCharge.findUnique({
    where: { id: chargeId },
    select: { status: true, amountCents: true },
  });

/** Valor do crédito; 0 = sem crédito (assentos). */
export function loyaltyCreditFor(
  program: { rewardType: string; rewardAmount: number },
  chargeAmountCents: number,
): number {
  switch (program.rewardType) {
    case "CREDIT_FIXED":
      return program.rewardAmount;
    case "CREDIT_PERCENT":
      return commissionOf(chargeAmountCents, program.rewardAmount);
    default:
      return 0;
  }
}

/** Aprova UM marco elegível. Idempotente: repetir não emite de novo. */
export async function approveLoyaltyReward(
  db: PrismaClient,
  rewardId: string,
  now: Date,
  lookup: LoyaltyChargeLookup = defaultLookup,
): Promise<LoyaltyApproval> {
  const head = await db.saasLoyaltyReward.findUnique({
    where: { id: rewardId },
    include: { program: true },
  });
  if (!head || head.status !== "ELIGIBLE" || head.graceEndsAt > now) {
    return "skipped";
  }

  // Assentos (só Flow): concede antes da virada; repetir é inofensivo.
  let grantId: string | null = null;
  const seat = SEAT_TARGETS[head.productKey];
  if (head.program.rewardType === "SEATS" && seat) {
    const charge = await lookup(db, head.chargeId);
    if (charge?.status === "paid") {
      const periodEndsAt = new Date(now);
      periodEndsAt.setUTCMonth(
        periodEndsAt.getUTCMonth() + (head.program.rewardMonths ?? 12),
      );
      const grant = await adminGrantAddon({
        organizationId: head.organizationId,
        actorId: "system:loyalty",
        productKey: seat.productKey,
        moduleKey: seat.moduleKey,
        stack: "add",
        metric: seat.metric,
        amount: head.program.rewardAmount,
        periodEndsAt,
        idempotencyKey: `loyalty:${head.id}`,
      });
      grantId = grant.id;
    }
  }

  const outcome = await saasTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SaasLoyaltyReward" WHERE id = ${rewardId} FOR UPDATE`;
    const row = await tx.saasLoyaltyReward.findUnique({
      where: { id: rewardId },
      include: { program: true },
    });
    if (!row || row.status !== "ELIGIBLE" || row.graceEndsAt > now) {
      return { kind: "skipped" as const };
    }
    // Programa encerrado não paga o que ainda não foi aprovado.
    if (row.program.status === "ENDED") {
      await tx.saasLoyaltyReward.update({
        where: { id: row.id },
        data: { status: "CANCELED", endedAt: now },
      });
      return { kind: "canceled" as const };
    }
    const charge = await lookup(tx, row.chargeId);
    if (!charge || charge.status !== "paid") {
      await tx.saasLoyaltyReward.update({
        where: { id: row.id },
        data: { status: "CANCELED", endedAt: now },
      });
      return { kind: "canceled" as const };
    }
    const already = await tx.saasLoyaltyReward.count({
      where: {
        programId: row.programId,
        organizationId: row.organizationId,
        status: "APPROVED",
      },
    });
    if (already >= row.program.maxPerOrganization) {
      await tx.saasLoyaltyReward.update({
        where: { id: row.id },
        data: { status: "REJECTED", endedAt: now },
      });
      return { kind: "rejected" as const };
    }

    let amountCents: number | null = null;
    let ledgerEntryId: string | null = null;
    let expiresAt: Date | null = null;
    if (row.program.rewardType !== "SEATS") {
      const amount = loyaltyCreditFor(row.program, charge.amountCents);
      if (amount <= 0) {
        await tx.saasLoyaltyReward.update({
          where: { id: row.id },
          data: { status: "REJECTED", endedAt: now },
        });
        return { kind: "rejected" as const };
      }
      const entry = await applyCreditEntryInTx(tx, {
        organizationId: row.organizationId,
        productKey: row.productKey,
        kind: "loyalty_reward",
        amountCents: amount,
        idempotencyKey: `loyalty:${row.id}`,
        refType: "loyalty",
        refId: row.id,
        reason: "Recompensa de fidelidade",
        actorUserId: "system:loyalty",
      });
      amountCents = amount;
      ledgerEntryId = entry.entryId;
      expiresAt = row.program.expiresAfterDays
        ? new Date(now.getTime() + row.program.expiresAfterDays * DAY_MS)
        : null;
    }
    await tx.saasLoyaltyReward.update({
      where: { id: row.id },
      data: {
        status: "APPROVED",
        approvedAt: now,
        amountCents,
        ledgerEntryId,
        grantId: grantId ?? row.grantId,
        expiresAt,
      },
    });
    return {
      kind: "approved" as const,
      organizationId: row.organizationId,
      productKey: row.productKey,
      amountCents,
      id: row.id,
    };
  });

  if (outcome.kind === "approved") {
    // Aviso interno ao cliente (nunca lança, idempotente). Fidelidade com
    // crédito é assunto financeiro: aparece na categoria Financeiro.
    await notifyOrganization(db, {
      organizationId: outcome.organizationId,
      productKey: outcome.productKey as "leadforge_flow" | "erp_juridico",
      category: "FINANCIAL",
      title: "Você ganhou uma recompensa de fidelidade",
      body:
        outcome.amountCents !== null
          ? "Um crédito de fidelidade foi adicionado e será abatido na sua próxima cobrança."
          : "Seus assentos extras de fidelidade foram liberados.",
      dedupKey: `loyalty:${outcome.id}`,
    });
  }
  return outcome.kind;
}

export interface LoyaltyRunResult {
  approved: number;
  canceled: number;
  rejected: number;
  expired: number;
  breakNotices: number;
}

/** Job `saas-fidelidade-processar`: aprova o que venceu a carência e expira o que passou da validade. */
export async function processLoyalty(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<LoyaltyRunResult> {
  const due = await db.saasLoyaltyReward.findMany({
    where: { status: "ELIGIBLE", graceEndsAt: { lte: now } },
    orderBy: { graceEndsAt: "asc" },
    take: 200,
    select: { id: true },
  });
  const result: LoyaltyRunResult = {
    approved: 0,
    canceled: 0,
    rejected: 0,
    expired: 0,
    breakNotices: 0,
  };
  for (const { id } of due) {
    const outcome = await approveLoyaltyReward(db, id, now);
    if (outcome === "approved") result.approved += 1;
    else if (outcome === "canceled") result.canceled += 1;
    else if (outcome === "rejected") result.rejected += 1;
  }
  const expiring = await db.saasLoyaltyReward.findMany({
    where: { status: "APPROVED", expiresAt: { lte: now } },
    orderBy: { expiresAt: "asc" },
    take: 200,
    select: { id: true },
  });
  for (const { id } of expiring) {
    if ((await expireLoyaltyReward(db, id, now)) === "expired") {
      result.expired += 1;
    }
  }
  result.breakNotices = await notifyBrokenSequences(db);
  return result;
}

/**
 * Avisa o cliente de que um pagamento em atraso quebrou a sequência da
 * fidelidade (uma vez por quebra: a chave leva o id da cobrança). Só avisa
 * vínculos de programa que ainda vale (não encerrado).
 */
export async function notifyBrokenSequences(db: PrismaClient): Promise<number> {
  const pending = await db.saasLoyaltyEnrollment.findMany({
    where: {
      brokenAt: { not: null },
      breakNotifiedAt: null,
      program: { status: { in: ["ACTIVE", "PAUSED"] }, deletedAt: null },
    },
    orderBy: { brokenAt: "asc" },
    take: 200,
    select: {
      id: true,
      organizationId: true,
      productKey: true,
      brokenChargeId: true,
    },
  });
  let sent = 0;
  for (const e of pending) {
    const outcome = await notifyOrganization(db, {
      organizationId: e.organizationId,
      productKey: e.productKey as "leadforge_flow" | "erp_juridico",
      category: "FINANCIAL",
      title: "Sua sequência de fidelidade foi reiniciada",
      body: "O último pagamento foi feito depois do vencimento, então a contagem de meses em dia da fidelidade recomeça. Pagando até o vencimento, você volta a acumular.",
      dedupKey: `loyalty-break:${e.id}:${e.brokenChargeId ?? "x"}`,
    });
    if (outcome.kind === "created" || outcome.kind === "duplicate") {
      await db.saasLoyaltyEnrollment.update({
        where: { id: e.id },
        data: { breakNotifiedAt: new Date() },
      });
      if (outcome.kind === "created") sent += 1;
    }
  }
  return sent;
}

/**
 * Quanto do crédito deste marco ainda existe, supondo que o saldo é consumido
 * do crédito mais ANTIGO para o mais novo (FIFO): créditos positivos até este
 * marco menos o que já foi abatido em cobranças.
 */
export function remainingOfReward(input: {
  amountCents: number;
  positivesThroughRewardCents: number;
  netConsumedCents: number;
  balanceCents: number;
}): number {
  const left = Math.min(
    input.amountCents,
    Math.max(0, input.positivesThroughRewardCents - input.netConsumedCents),
  );
  return Math.max(0, Math.min(left, input.balanceCents));
}

export async function expireLoyaltyReward(
  db: PrismaClient,
  rewardId: string,
  now: Date,
): Promise<"expired" | "skipped"> {
  return saasTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SaasLoyaltyReward" WHERE id = ${rewardId} FOR UPDATE`;
    const row = await tx.saasLoyaltyReward.findUnique({
      where: { id: rewardId },
    });
    if (
      !row ||
      row.status !== "APPROVED" ||
      !row.expiresAt ||
      row.expiresAt > now ||
      !row.amountCents ||
      !row.ledgerEntryId
    ) {
      return "skipped" as const;
    }
    const entry = await tx.saasCreditLedgerEntry.findUnique({
      where: { id: row.ledgerEntryId },
      include: { wallet: true },
    });
    if (!entry) return "skipped" as const;
    const entries = await tx.saasCreditLedgerEntry.findMany({
      where: { walletId: entry.walletId },
      select: { kind: true, amountCents: true, createdAt: true },
    });
    const positives = entries
      .filter((e) => e.amountCents > 0 && e.createdAt <= entry.createdAt)
      .reduce((sum, e) => sum + e.amountCents, 0);
    const applied = entries
      .filter(
        (e) => e.kind === "charge_applied" || e.kind === "charge_restored",
      )
      .reduce((sum, e) => sum + e.amountCents, 0);
    const remaining = remainingOfReward({
      amountCents: row.amountCents,
      positivesThroughRewardCents: positives,
      netConsumedCents: Math.max(0, -applied),
      balanceCents: entry.wallet.balanceCents,
    });
    if (remaining > 0) {
      await applyCreditEntryInTx(tx, {
        organizationId: entry.wallet.organizationId,
        productKey: entry.wallet.productKey,
        kind: "loyalty_expired",
        amountCents: -remaining,
        idempotencyKey: `loyalty-exp:${row.id}`,
        refType: "loyalty",
        refId: row.id,
        reason: "Crédito de fidelidade vencido",
        actorUserId: "system:loyalty",
      });
    }
    await tx.saasLoyaltyReward.update({
      where: { id: row.id },
      data: { status: "EXPIRED", endedAt: now },
    });
    return "expired" as const;
  });
}

/**
 * Estorno ou chargeback da cobrança que fechou o marco. Chamar DENTRO da
 * transação do evento: marco ainda elegível → cancelado; já aprovado → crédito
 * devolvido até o saldo que ainda existe (o que já foi usado não volta).
 * Assentos não são revogados aqui (revisão manual).
 */
export async function reverseLoyaltyForCharge(
  tx: Prisma.TransactionClient,
  input: { chargeId: string; now: Date },
): Promise<{ canceled: number; reversedCents: number }> {
  const rewards = await tx.saasLoyaltyReward.findMany({
    where: {
      chargeId: input.chargeId,
      status: { in: ["ELIGIBLE", "APPROVED"] },
    },
    select: { id: true },
  });
  let canceled = 0;
  let reversedCents = 0;
  for (const { id } of rewards) {
    await tx.$queryRaw`SELECT id FROM "SaasLoyaltyReward" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.saasLoyaltyReward.findUnique({ where: { id } });
    if (!row) continue;
    if (row.status === "ELIGIBLE") {
      await tx.saasLoyaltyReward.update({
        where: { id },
        data: { status: "CANCELED", endedAt: input.now },
      });
      canceled += 1;
      continue;
    }
    if (row.status !== "APPROVED") continue;
    if (row.ledgerEntryId && row.amountCents) {
      const entry = await tx.saasCreditLedgerEntry.findUnique({
        where: { id: row.ledgerEntryId },
        include: { wallet: true },
      });
      if (entry) {
        const back = Math.min(row.amountCents, entry.wallet.balanceCents);
        if (back > 0) {
          await applyCreditEntryInTx(tx, {
            organizationId: entry.wallet.organizationId,
            productKey: entry.wallet.productKey,
            kind: "loyalty_reversal",
            amountCents: -back,
            idempotencyKey: `loyalty-rev:${row.id}`,
            refType: "loyalty",
            refId: row.id,
            reason:
              back < row.amountCents
                ? `Estorno parcial: ${row.amountCents - back} centavos já usados`
                : "Estorno da cobrança do marco",
            actorUserId: "system:loyalty",
          });
          reversedCents += back;
        }
      }
    }
    await tx.saasLoyaltyReward.update({
      where: { id },
      data: { status: "REVERSED", endedAt: input.now },
    });
  }
  return { canceled, reversedCents };
}
