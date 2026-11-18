/**
 * Comissão de afiliado nas mensalidades SEGUINTES à primeira (Feature-047.2).
 *
 * A primeira cobrança segue o caminho de sempre (carência → aprovação, em
 * `rewards.ts`). Cada cobrança paga DEPOIS dela, da mesma assinatura, gera
 * uma comissão `ACCRUED` com a mesma carência do programa, até o fim da
 * campanha do afiliado. O cron a libera (`AVAILABLE`) quando a carência vence
 * E o vínculo já foi aprovado.
 *
 * Quantas mensalidades já contaram é medido pelas COBRANÇAS PAGAS da
 * assinatura desde a primeira (não pelas comissões gravadas): assim a conta
 * não depende da ordem (a 2ª mensalidade pode ser paga enquanto a 1ª ainda
 * está em carência e sem comissão criada).
 *
 * Idempotente: a chave única (vínculo, cobrança) absorve o replay do webhook.
 * Chamar DENTRO da transação da baixa da cobrança.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { getProgram } from "./growth";
import { campaignOf, monthsCoveredBy, quoteCommission } from "./commission";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Vínculo de afiliado que ainda rende comissão (em carência ou aprovado). */
const LIVE_STATES = ["ELIGIBLE", "APPROVED", "CONVERTED"] as const;
const APPROVED_STATES = ["APPROVED", "CONVERTED"] as const;

export type InstallmentOutcome =
  | "created"
  | "no_affiliate"
  | "first_charge"
  | "not_paid"
  | "campaign_done";

export async function accrueInstallmentCommission(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; chargeId: string; now: Date },
): Promise<InstallmentOutcome> {
  const attribution = await tx.saasReferralAttribution.findFirst({
    where: {
      organizationId: input.organizationId,
      status: { in: [...LIVE_STATES] },
      code: { kind: "AFFILIATE" },
    },
    orderBy: { createdAt: "asc" },
    include: { code: true },
  });
  if (!attribution?.chargeId) return "no_affiliate";
  if (attribution.chargeId === input.chargeId) return "first_charge";

  const [first, charge] = await Promise.all([
    tx.saasCharge.findUnique({
      where: { id: attribution.chargeId },
      select: { subscriptionId: true, periodStart: true },
    }),
    tx.saasCharge.findUnique({
      where: { id: input.chargeId },
      select: {
        status: true,
        amountCents: true,
        billingCycle: true,
        subscriptionId: true,
        periodStart: true,
      },
    }),
  ]);
  if (!first || !charge || charge.status !== "paid") return "not_paid";
  // Só a mesma assinatura (o mesmo produto) da primeira cobrança.
  if (charge.subscriptionId !== first.subscriptionId) return "no_affiliate";
  if (charge.periodStart <= first.periodStart) return "first_charge";

  const before = await tx.saasCharge.findMany({
    where: {
      subscriptionId: first.subscriptionId,
      status: "paid",
      periodStart: { gte: first.periodStart, lt: charge.periodStart },
    },
    select: { billingCycle: true },
  });
  const monthsAlready = before.reduce(
    (sum, c) => sum + monthsCoveredBy(c.billingCycle),
    0,
  );

  const program = await getProgram(tx, attribution.productKey ?? "");
  const quote = quoteCommission({
    campaign: campaignOf(attribution.code, program.affiliateCommissionBps),
    chargeAmountCents: charge.amountCents,
    cycle: charge.billingCycle,
    monthsAlreadyCommissioned: monthsAlready,
  });
  if (quote.amountCents <= 0) return "campaign_done";

  await tx.saasAffiliateCommission.createMany({
    data: [
      {
        attributionId: attribution.id,
        codeId: attribution.codeId,
        chargeId: input.chargeId,
        amountCents: quote.amountCents,
        monthsCovered: quote.monthsCommissioned,
        installmentFrom: quote.installmentFrom,
        status: "ACCRUED",
        availableAt: new Date(
          input.now.getTime() + program.validationDays * DAY_MS,
        ),
      },
    ],
    // Replay do mesmo pagamento: a chave (vínculo, cobrança) já existe.
    skipDuplicates: true,
  });
  return "created";
}

/**
 * Estorno de UMA cobrança: a comissão daquela mensalidade vira `REVERSED`
 * (se já estava paga, o `paidAt` fica e a recuperação é manual, como hoje).
 */
export async function reverseInstallmentCommission(
  tx: Prisma.TransactionClient,
  input: { chargeId: string; now: Date },
): Promise<number> {
  const r = await tx.saasAffiliateCommission.updateMany({
    where: { chargeId: input.chargeId, status: { not: "REVERSED" } },
    data: { status: "REVERSED", reversedAt: input.now },
  });
  return r.count;
}

/**
 * Cron: libera as comissões em carência cujo prazo venceu, só de vínculos já
 * aprovados (se o vínculo foi cancelado, elas foram estornadas junto).
 */
export async function releaseAccruedCommissions(
  db: Db,
  now: Date = new Date(),
): Promise<number> {
  const r = await db.saasAffiliateCommission.updateMany({
    where: {
      status: "ACCRUED",
      availableAt: { lte: now },
      attribution: { status: { in: [...APPROVED_STATES] } },
    },
    data: { status: "AVAILABLE" },
  });
  return r.count;
}
