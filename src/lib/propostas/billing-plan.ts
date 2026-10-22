import { z } from "zod";
import { splitProposalAmounts } from "./status";
import type { ProposalItem } from "./types";
import {
  assertDownPaymentFeasible,
  distributeCents,
  InitialChargeError,
} from "./initial-charge";
import {
  commercialTermsV2Schema,
  type CommercialTermsV2,
} from "./commercial-terms";

export const BILLING_PLAN_V2_VERSION = 2 as const;

export const contractTermMonthsSchema = z.number().int().min(1).max(60);
export const recurringCadenceMonthsSchema = z
  .number()
  .int()
  .refine((value) => [1, 3, 6, 12].includes(value), {
    message:
      "Cadência recorrente deve ser mensal, trimestral, semestral ou anual",
  });
export const billingPlanMonthSchema = z.number().int().min(1).max(60);

export const billingPlanTermsV2Schema = z
  .object({
    contractTermMonths: contractTermMonthsSchema,
    recurringCadenceMonths: recurringCadenceMonthsSchema,
    setupInstallmentCount: billingPlanMonthSchema,
    setupInstallmentCadenceMonths: billingPlanMonthSchema,
  })
  .strict();

export const proposalBillingPlanV2StateSchema = billingPlanTermsV2Schema
  .extend({
    billingPlanVersion: z.literal(BILLING_PLAN_V2_VERSION),
    commercialTermsSnapshot: commercialTermsV2Schema,
  })
  .strict();

export type BillingPlanTermsV2 = z.infer<typeof billingPlanTermsV2Schema>;

export interface BillingPlanInput extends BillingPlanTermsV2 {
  items: ProposalItem[];
  discountPercent: number | null | undefined;
}

export interface BillingPlanCycleV2 {
  cycleIndex: number;
  monthOffset: number;
  recurringCents: number;
  setupCents: number;
  totalCents: number;
}

export interface BillingPlanV2 {
  version: typeof BILLING_PLAN_V2_VERSION;
  termMonths: number;
  cycles: BillingPlanCycleV2[];
  recurringTotalCents: number;
  setupTotalCents: number;
  contractTotalCents: number;
}

export interface ProposalBillingPlanState {
  billingPlanVersion: number | null | undefined;
  contractTermMonths: number | null | undefined;
  recurringCadenceMonths: number | null | undefined;
  setupInstallmentCount: number | null | undefined;
  setupInstallmentCadenceMonths: number | null | undefined;
  commercialTermsSnapshot: CommercialTermsV2 | null | undefined;
  items: ProposalItem[];
  discountPercent: number | null | undefined;
}

export class BillingPlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingPlanValidationError";
  }
}

function toCents(value: number, field: string): number {
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || !Number.isSafeInteger(cents) || cents < 0) {
    throw new BillingPlanValidationError(`${field} possui valor inválido`);
  }
  return cents;
}

function addSafe(a: number, b: number): number {
  const total = a + b;
  if (!Number.isSafeInteger(total)) {
    throw new BillingPlanValidationError(
      "O total do plano ultrapassa o limite seguro",
    );
  }
  return total;
}

/** Planner puro: não usa Prisma, relógio nem conceitos do Mercado Pago. */
export function planProposalBilling(input: BillingPlanInput): BillingPlanV2 {
  const parsedTerms = billingPlanTermsV2Schema.safeParse({
    contractTermMonths: input.contractTermMonths,
    recurringCadenceMonths: input.recurringCadenceMonths,
    setupInstallmentCount: input.setupInstallmentCount,
    setupInstallmentCadenceMonths: input.setupInstallmentCadenceMonths,
  });
  if (!parsedTerms.success) {
    throw new BillingPlanValidationError(
      parsedTerms.error.issues[0]?.message ?? "Plano de cobrança inválido",
    );
  }
  if (
    input.discountPercent != null &&
    (!Number.isFinite(input.discountPercent) ||
      input.discountPercent < 0 ||
      input.discountPercent > 100)
  ) {
    throw new BillingPlanValidationError("Desconto percentual inválido");
  }

  const terms = parsedTerms.data;
  const amounts = splitProposalAmounts(input.items, input.discountPercent);
  const recurringPerCycleCents = toCents(
    amounts.recurringNet,
    "Valor recorrente",
  );
  const setupTotalCents = toCents(amounts.setupNet, "Valor de setup");

  if (
    setupTotalCents > 0 &&
    (terms.setupInstallmentCount - 1) * terms.setupInstallmentCadenceMonths >=
      terms.contractTermMonths
  ) {
    throw new BillingPlanValidationError(
      "O parcelamento do setup ultrapassa o prazo do contrato",
    );
  }

  const amountsByMonth = new Map<
    number,
    { recurringCents: number; setupCents: number }
  >();
  const atMonth = (monthOffset: number) => {
    const current = amountsByMonth.get(monthOffset);
    if (current) return current;
    const created = { recurringCents: 0, setupCents: 0 };
    amountsByMonth.set(monthOffset, created);
    return created;
  };

  let recurringTotalCents = 0;
  if (recurringPerCycleCents > 0) {
    for (
      let monthOffset = 0;
      monthOffset < terms.contractTermMonths;
      monthOffset += terms.recurringCadenceMonths
    ) {
      atMonth(monthOffset).recurringCents = recurringPerCycleCents;
      recurringTotalCents = addSafe(
        recurringTotalCents,
        recurringPerCycleCents,
      );
    }
  }

  if (setupTotalCents > 0) {
    const installments = distributeCents(
      setupTotalCents,
      terms.setupInstallmentCount,
    );
    installments.forEach((installmentCents, index) => {
      const monthOffset = index * terms.setupInstallmentCadenceMonths;
      atMonth(monthOffset).setupCents = installmentCents;
    });
  }

  const cycles = [...amountsByMonth.entries()]
    .sort(([left], [right]) => left - right)
    .map(([monthOffset, amountsAtMonth], index) => ({
      cycleIndex: index + 1,
      monthOffset,
      recurringCents: amountsAtMonth.recurringCents,
      setupCents: amountsAtMonth.setupCents,
      totalCents: addSafe(
        amountsAtMonth.recurringCents,
        amountsAtMonth.setupCents,
      ),
    }));

  return {
    version: BILLING_PLAN_V2_VERSION,
    termMonths: terms.contractTermMonths,
    cycles,
    recurringTotalCents,
    setupTotalCents,
    contractTotalCents: addSafe(recurringTotalCents, setupTotalCents),
  };
}

/**
 * Valida a coerência dos campos persistidos. null continua sendo v1; v2 só
 * existe quando todos os campos e o snapshot versionado estão presentes.
 */
export function validateProposalBillingPlanState(
  input: ProposalBillingPlanState,
): BillingPlanV2 | null {
  if (input.billingPlanVersion == null) {
    const hasOrphanV2Field = [
      input.contractTermMonths,
      input.recurringCadenceMonths,
      input.setupInstallmentCount,
      input.setupInstallmentCadenceMonths,
      input.commercialTermsSnapshot,
    ].some((value) => value != null);
    if (hasOrphanV2Field) {
      throw new BillingPlanValidationError(
        "Campos comerciais v2 exigem billingPlanVersion = 2",
      );
    }
    return null;
  }

  const parsed = proposalBillingPlanV2StateSchema.safeParse({
    billingPlanVersion: input.billingPlanVersion,
    contractTermMonths: input.contractTermMonths,
    recurringCadenceMonths: input.recurringCadenceMonths,
    setupInstallmentCount: input.setupInstallmentCount,
    setupInstallmentCadenceMonths: input.setupInstallmentCadenceMonths,
    commercialTermsSnapshot: input.commercialTermsSnapshot,
  });
  if (!parsed.success) {
    throw new BillingPlanValidationError(
      parsed.error.issues[0]?.message ?? "Condições comerciais v2 inválidas",
    );
  }

  // Entrada (FIX.12): nunca negativa, nunca maior que o elegível, com prazo
  // do saldo quando sobra saldo. Mesma regra do cálculo da cobrança.
  try {
    assertDownPaymentFeasible(
      input.items,
      input.discountPercent,
      parsed.data.commercialTermsSnapshot,
    );
  } catch (error) {
    if (error instanceof InitialChargeError) {
      throw new BillingPlanValidationError(error.message);
    }
    throw error;
  }

  return planProposalBilling({
    items: input.items,
    discountPercent: input.discountPercent,
    contractTermMonths: parsed.data.contractTermMonths,
    recurringCadenceMonths: parsed.data.recurringCadenceMonths,
    setupInstallmentCount: parsed.data.setupInstallmentCount,
    setupInstallmentCadenceMonths: parsed.data.setupInstallmentCadenceMonths,
  });
}
