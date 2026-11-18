/**
 * Recompensas da indicação (Feature-038.2): aprovação depois da carência,
 * emissão idempotente (assentos, crédito ou comissão de afiliado) e reversão
 * no estorno. Fluxo:
 *
 *   ELIGIBLE (pagamento confirmado) ──carência vencida e cobrança ainda paga──▶
 *   APPROVED + benefício; cobrança que deixou de estar paga ▶ CANCELED;
 *   limite por quem indica estourado ▶ REJECTED (REFERRER_LIMIT).
 *
 * Tudo que mexe em dinheiro (crédito, comissão e a virada de estado) acontece
 * numa só transação, com a atribuição travada: duas rotinas ao mesmo tempo nunca
 * emitem duas vezes. Assentos usam `adminGrantAddon` (idempotente pela chave
 * `referral:<id>`) ANTES da virada: se a rotina cair no meio, a próxima repete
 * o conceder sem duplicar.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api-errors";
import { adminGrantAddon } from "@backend/lib/saas-catalog/admin-grants";
import { applyCreditEntryInTx } from "@backend/lib/saas-credits/wallet";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { commissionOf } from "./code";
import { campaignOf, quoteCommission } from "./commission";
import { getProgram, type GrowthProgramDTO } from "./growth";
import type { CommissionDTO } from "./status";

type Db = PrismaClient | Prisma.TransactionClient;

/** Destino dos assentos por produto. Só o Flow tem assento hoje. */
export const SEAT_TARGETS: Readonly<
  Record<
    string,
    { productKey: "leadforge_flow"; moduleKey: string; metric: string }
  >
> = {
  leadforge_flow: {
    productKey: "leadforge_flow",
    moduleKey: "flow.crm",
    metric: "users",
  },
};

export interface ChargeFacts {
  status: string;
  amountCents: number;
  /** Feature-047: ciclo da cobrança (anual = 12 meses); ausente = mensal. */
  billingCycle?: "monthly" | "yearly";
}

export type ChargeLookup = (
  db: Db,
  chargeId: string,
) => Promise<ChargeFacts | null>;

export const defaultChargeLookup: ChargeLookup = async (db, chargeId) =>
  db.saasCharge.findUnique({
    where: { id: chargeId },
    select: { status: true, amountCents: true, billingCycle: true },
  });

export type ApprovalOutcome = "approved" | "canceled" | "rejected" | "skipped";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Valor do crédito pelo tipo do programa; 0 = sem crédito (assentos). */
export function creditAmountFor(
  program: Pick<GrowthProgramDTO, "rewardType" | "rewardAmount">,
  chargeAmountCents: number,
): number {
  switch (program.rewardType) {
    case "CREDIT_FIXED":
      return program.rewardAmount;
    case "CREDIT_PERCENT":
    case "DISCOUNT":
      // Pontos-base sobre a cobrança que gerou a indicação, arredondado.
      return commissionOf(chargeAmountCents, program.rewardAmount);
    default:
      return 0;
  }
}

/**
 * Aprova UMA indicação elegível. Idempotente: repetir não emite de novo.
 */
export async function approveAttribution(
  db: PrismaClient,
  attributionId: string,
  now: Date,
  lookup: ChargeLookup = defaultChargeLookup,
): Promise<ApprovalOutcome> {
  const head = await db.saasReferralAttribution.findUnique({
    where: { id: attributionId },
    include: { code: true },
  });
  if (!head || head.status !== "ELIGIBLE") return "skipped";
  const program = await getProgram(db, head.productKey ?? "");

  // Assentos (só indicação de cliente do Flow): concede antes da virada.
  let rewardGrantId: string | null = null;
  const seatTarget = SEAT_TARGETS[head.productKey ?? ""];
  const wantsSeats =
    head.code.kind === "REFERRAL" &&
    head.code.organizationId !== null &&
    program.rewardType === "SEATS" &&
    seatTarget !== undefined;
  if (wantsSeats && head.chargeId) {
    const charge = await lookup(db, head.chargeId);
    if (charge?.status === "paid") {
      const periodEndsAt = new Date(now);
      periodEndsAt.setUTCMonth(
        periodEndsAt.getUTCMonth() + (program.rewardMonths ?? 12),
      );
      const grant = await adminGrantAddon({
        organizationId: head.code.organizationId!,
        actorId: "system:referral",
        productKey: seatTarget!.productKey,
        moduleKey: seatTarget!.moduleKey,
        stack: "add",
        metric: seatTarget!.metric,
        amount: program.rewardAmount,
        periodEndsAt,
        idempotencyKey: `referral:${head.id}`,
      });
      rewardGrantId = grant.id;
    }
  }

  return saasTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SaasReferralAttribution" WHERE id = ${attributionId} FOR UPDATE`;
    const row = await tx.saasReferralAttribution.findUnique({
      where: { id: attributionId },
      include: { code: true },
    });
    if (!row || row.status !== "ELIGIBLE") return "skipped" as const;

    const charge = row.chargeId ? await lookup(tx, row.chargeId) : null;
    if (!charge || charge.status !== "paid") {
      await tx.saasReferralAttribution.update({
        where: { id: row.id },
        data: { status: "CANCELED", reversedAt: now },
      });
      return "canceled" as const;
    }

    // Teto de recompensas por quem indica (indicação de cliente).
    if (
      row.code.kind === "REFERRAL" &&
      program.maxRewardsPerReferrer !== null
    ) {
      const already = await tx.saasReferralAttribution.count({
        where: {
          codeId: row.codeId,
          status: { in: ["APPROVED", "CONVERTED"] },
        },
      });
      if (already >= program.maxRewardsPerReferrer) {
        await tx.saasReferralAttribution.update({
          where: { id: row.id },
          data: { status: "REJECTED", rejectReason: "REFERRER_LIMIT" },
        });
        return "rejected" as const;
      }
    }

    let commissionCents: number | null = null;
    if (row.code.kind === "REFERRAL" && row.code.organizationId) {
      const amount = creditAmountFor(program, charge.amountCents);
      if (amount > 0) {
        await applyCreditEntryInTx(tx, {
          organizationId: row.code.organizationId,
          productKey: row.productKey ?? "",
          kind: "referral_reward",
          amountCents: amount,
          idempotencyKey: `referral:${row.id}`,
          refType: "referral",
          refId: row.id,
          reason: "Recompensa de indicação",
          actorUserId: "system:referral",
        });
      }
    } else if (row.code.kind === "AFFILIATE") {
      // Feature-047: campanha do afiliado (% ou fixo, N mensalidades); o
      // anual comissiona pelo equivalente mensal × meses.
      const quote = quoteCommission({
        campaign: campaignOf(row.code, program.affiliateCommissionBps),
        chargeAmountCents: charge.amountCents,
        cycle: charge.billingCycle ?? "monthly",
        monthsAlreadyCommissioned: 0,
      });
      commissionCents = quote.amountCents;
      if (commissionCents > 0) {
        // Feature-047.2: uma comissão por (vínculo, cobrança) — esta é a
        // da 1ª mensalidade; as seguintes vêm de `installments.ts`.
        await tx.saasAffiliateCommission.createMany({
          data: [
            {
              attributionId: row.id,
              codeId: row.codeId,
              chargeId: row.chargeId,
              amountCents: commissionCents,
              monthsCovered: quote.monthsCommissioned,
              installmentFrom: quote.installmentFrom,
              status: "AVAILABLE",
              availableAt: now,
            },
          ],
          skipDuplicates: true,
        });
      }
    }

    await tx.saasReferralAttribution.update({
      where: { id: row.id },
      data: {
        status: "APPROVED",
        approvedAt: now,
        convertedAt: now,
        commissionCents,
        rewardGrantId: rewardGrantId ?? row.rewardGrantId,
      },
    });
    return "approved" as const;
  });
}

/**
 * Desfaz a recompensa de uma indicação já aprovada (estorno ou chargeback da
 * cobrança que a originou). Chamar DENTRO da transação do evento. Crédito: estorna
 * até o saldo que ainda existe (o que já foi gasto não volta, vira "shortfall"
 * na razão). Comissão: marcada `REVERSED`; se já estava paga, o `paidAt` fica
 * e a recuperação é manual. Assentos não são revogados aqui (revisão manual).
 */
export async function reverseApprovedReward(
  tx: Prisma.TransactionClient,
  attributionId: string,
  now: Date,
): Promise<{ reversedCents: number; shortfallCents: number }> {
  await tx.$queryRaw`SELECT id FROM "SaasReferralAttribution" WHERE id = ${attributionId} FOR UPDATE`;
  const row = await tx.saasReferralAttribution.findUnique({
    where: { id: attributionId },
    include: { code: true },
  });
  if (!row || (row.status !== "APPROVED" && row.status !== "CONVERTED")) {
    return { reversedCents: 0, shortfallCents: 0 };
  }

  let reversedCents = 0;
  let shortfallCents = 0;
  const reward = await tx.saasCreditLedgerEntry.findFirst({
    where: { refType: "referral", refId: row.id, kind: "referral_reward" },
    include: { wallet: true },
  });
  if (reward) {
    const balance = reward.wallet.balanceCents;
    reversedCents = Math.min(reward.amountCents, balance);
    shortfallCents = reward.amountCents - reversedCents;
    if (reversedCents > 0) {
      await applyCreditEntryInTx(tx, {
        organizationId: reward.wallet.organizationId,
        productKey: reward.wallet.productKey,
        kind: "referral_reversal",
        amountCents: -reversedCents,
        idempotencyKey: `referral-rev:${row.id}`,
        refType: "referral",
        refId: row.id,
        reason:
          shortfallCents > 0
            ? `Estorno parcial: ${shortfallCents} centavos já usados`
            : "Estorno da cobrança indicada",
        actorUserId: "system:referral",
      });
    }
  }
  await tx.saasAffiliateCommission.updateMany({
    where: { attributionId: row.id, status: { not: "REVERSED" } },
    data: { status: "REVERSED", reversedAt: now },
  });
  await tx.saasReferralAttribution.update({
    where: { id: row.id },
    data: { status: "CANCELED", reversedAt: now },
  });
  return { reversedCents, shortfallCents };
}

/* ------------------------------ comissões ------------------------------ */

export async function listCommissions(db: Db): Promise<CommissionDTO[]> {
  const rows = await db.saasAffiliateCommission.findMany({
    orderBy: { createdAt: "desc" },
    take: 300,
    include: {
      attribution: {
        select: { code: { select: { code: true, affiliateName: true } } },
      },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    code: c.attribution.code.code,
    affiliate: c.attribution.code.affiliateName ?? "Afiliado",
    amountCents: c.amountCents,
    status: c.status,
    availableAt: c.availableAt.toISOString(),
    paidAt: c.paidAt?.toISOString() ?? null,
    paymentNote: c.paymentNote,
    reversedAt: c.reversedAt?.toISOString() ?? null,
    /** Estornada depois de paga: o valor precisa ser recuperado fora do sistema. */
    needsRecovery: c.status === "REVERSED" && c.paidAt !== null,
    installmentFrom: c.installmentFrom,
    monthsCovered: c.monthsCovered,
  }));
}

/** Registra o pagamento manual. Repetir em comissão já paga não muda nada. */
export async function markCommissionPaid(
  db: Db,
  id: string,
  actorId: string,
  note: string | null,
  now: Date = new Date(),
): Promise<void> {
  const row = await db.saasAffiliateCommission.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!row) throw new BadRequestError("comissão inexistente");
  if (row.status === "PAID") return;
  const changed = await db.saasAffiliateCommission.updateMany({
    where: { id, status: { in: ["AVAILABLE", "ACCRUED"] } },
    data: { status: "PAID", paidAt: now, paidById: actorId, paymentNote: note },
  });
  if (changed.count !== 1) {
    throw new BadRequestError("esta comissão não pode ser marcada como paga");
  }
}

export { DAY_MS };
