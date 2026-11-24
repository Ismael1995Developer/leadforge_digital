/**
 * Ganchos da indicação no ciclo de cobrança (Feature-038.1). Chamados DENTRO
 * da transação de `applySubscriptionEvent`, depois do estado da cobrança:
 *
 * - pagamento confirmado → a indicação da organização vira `ELIGIBLE` (uma vez,
 *   guardada pelo estado) e guarda a cobrança e o fim da carência;
 * - estorno ou chargeback → vira `CANCELED` se ainda não foi aprovada. Se já foi
 *   aprovada, a reversão é da 038.2 (aqui só deixa registrado na trilha).
 *
 * Idempotentes: repetir o evento não muda nada. NÃO emitem recompensa.
 */

import type { Prisma } from "@prisma/client";
import { getProgram } from "./growth";
import { reverseLoyaltyForCharge } from "../saas-loyalty/rewards";
import { reverseApprovedReward } from "./rewards";
import {
  accrueInstallmentCommission,
  reverseInstallmentCommission,
} from "./installments";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Cobrança paga: (1) a indicação pendente vira elegível pela 1ª cobrança;
 * (2) Feature-047.2: cobranças seguintes de um cliente de afiliado geram a
 * comissão daquela mensalidade (em carência), até o fim da campanha.
 */
export async function onChargePaid(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; chargeId: string; now: Date },
): Promise<void> {
  await markFirstChargeEligible(tx, input);
  await accrueInstallmentCommission(tx, input);
}

async function markFirstChargeEligible(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; chargeId: string; now: Date },
): Promise<void> {
  const attribution = await tx.saasReferralAttribution.findFirst({
    where: {
      organizationId: input.organizationId,
      status: "PENDING",
    },
    select: { id: true, productKey: true },
  });
  if (!attribution) return;
  const program = await getProgram(tx, attribution.productKey ?? "");
  await tx.saasReferralAttribution.updateMany({
    // A guarda de estado torna o replay do webhook inofensivo.
    where: { id: attribution.id, status: "PENDING" },
    data: {
      status: "ELIGIBLE",
      eligibleAt: input.now,
      chargeId: input.chargeId,
      validationEndsAt: new Date(
        input.now.getTime() + program.validationDays * DAY_MS,
      ),
    },
  });
}

export async function onChargeReversed(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; chargeId: string; now?: Date },
): Promise<{ canceled: boolean; alreadyApproved: boolean }> {
  const now = input.now ?? new Date();
  // Feature-047.2: a comissão DESTA mensalidade (se houver) é estornada.
  await reverseInstallmentCommission(tx, { chargeId: input.chargeId, now });
  // Feature-056.2: o marco de fidelidade fechado por esta cobrança também cai
  // (elegível vira cancelado; aprovado devolve o crédito até o saldo que resta).
  await reverseLoyaltyForCharge(tx, { chargeId: input.chargeId, now });
  const toCancel = await tx.saasReferralAttribution.findMany({
    where: {
      organizationId: input.organizationId,
      chargeId: input.chargeId,
      status: { in: ["PENDING", "ELIGIBLE"] },
    },
    select: { id: true },
  });
  const canceled = await tx.saasReferralAttribution.updateMany({
    where: {
      id: { in: toCancel.map((a) => a.id) },
      status: { in: ["PENDING", "ELIGIBLE"] },
    },
    data: { status: "CANCELED" },
  });
  if (canceled.count > 0) {
    // Vínculo cancelado pela 1ª cobrança: as mensalidades seguintes que já
    // estavam em carência também saem.
    await tx.saasAffiliateCommission.updateMany({
      where: {
        attributionId: { in: toCancel.map((a) => a.id) },
        status: { not: "REVERSED" },
      },
      data: { status: "REVERSED", reversedAt: now },
    });
    return { canceled: true, alreadyApproved: false };
  }
  // Feature-038.2: indicação já aprovada → desfaz o benefício (crédito até o
  // saldo que resta, comissão marcada como estornada).
  const approved = await tx.saasReferralAttribution.findMany({
    where: {
      organizationId: input.organizationId,
      chargeId: input.chargeId,
      status: { in: ["APPROVED", "CONVERTED"] },
    },
    select: { id: true },
  });
  for (const row of approved) {
    await reverseApprovedReward(tx, row.id, input.now ?? new Date());
  }
  return { canceled: false, alreadyApproved: approved.length > 0 };
}
