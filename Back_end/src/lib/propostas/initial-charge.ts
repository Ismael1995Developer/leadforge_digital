/**
 * Cobrança inicial de uma proposta aceita (FIX.12) — regra PURA: sem Prisma,
 * sem relógio implícito, sem gateway. Recebe o snapshot ACEITO (a versão da
 * proposta que o cliente viu e aceitou — `ProposalVersion` em
 * `acceptedVersion`), nunca a proposta editável, e devolve o que é devido.
 *
 * Regras (decisões do proprietário):
 * - avulso (nenhum item recorrente) → cobra no ACEITE;
 * - recorrente/híbrido → o contrato vem primeiro; a cobrança inicial
 *   (setup/entrada) só nasce na ASSINATURA;
 * - a mensalidade NUNCA é cobrança inicial daqui: continua no motor
 *   recorrente (`resolveRecurringAmountCents` só informa o valor);
 * - setup/entrada são sempre não recorrentes e vencem em 3 dias.
 * Preço, desconto e percentual saem do snapshot; o navegador só escolhe o
 * método de pagamento, validado contra o snapshot.
 */

import { applyDiscountBps, pixDiscountBpsFor } from "./payment-methods";
import type { CommercialTermsV2 } from "./commercial-terms";
import { splitProposalAmounts } from "./status";
import type { ProposalItem } from "./types";
import { addDaysToDateKey } from "@backend/lib/ciclo-vida/status";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";

/** Prazo da cobrança inicial (setup/entrada): 3 dias corridos. */
export const INITIAL_CHARGE_DUE_DAYS = 3;

export type InitialChargeMoment = "ACCEPTANCE" | "SIGNATURE";

export interface AcceptedBillingSnapshot {
  items: ProposalItem[];
  discountPercent: number | null | undefined;
  commercialTermsSnapshot: CommercialTermsV2 | null | undefined;
  /**
   * Parcelamento do setup do plano v2 (`setupInstallmentCount` /
   * `setupInstallmentCadenceMonths` da versão aceita). Ausente/1 = à vista.
   */
  setupInstallmentCount?: number | null;
  setupInstallmentCadenceMonths?: number | null;
}

export interface InitialChargeComponent {
  kind: "SETUP" | "DOWN_PAYMENT";
  cents: number;
}

/**
 * Cobranças que seguem a inicial: parcelas seguintes do setup ou saldo da
 * entrada (em N parcelas quando o setup é parcelado). Nunca são iniciais.
 */
export interface InitialChargeFollowUp {
  /** 1 = primeira depois da inicial. */
  sequence: number;
  amountCents: number;
  dueAt: Date;
  description: string;
}

export type InitialChargeResolution =
  | { kind: "NONE" }
  | {
      kind: "INITIAL_CHARGE";
      moment: InitialChargeMoment;
      amountCents: number;
      components: InitialChargeComponent[];
      dueAt: Date;
      description: string;
      /** Parcelas/saldo que seguem a inicial (vazio quando é o valor cheio). */
      followUps: InitialChargeFollowUp[];
    };

export class InitialChargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitialChargeError";
  }
}

function toCents(value: number): number {
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || !Number.isSafeInteger(cents) || cents < 0) {
    throw new InitialChargeError("Valor da proposta inválido");
  }
  return cents;
}

/**
 * Divide centavos sem float; o resto vai, um centavo por vez, das primeiras
 * para as últimas parcelas (R$100 / 3 = 33,34 + 33,33 + 33,33). A soma das
 * partes é SEMPRE o total.
 */
export function distributeCents(
  totalCents: number,
  installments: number,
): number[] {
  const base = Math.floor(totalCents / installments);
  const remainder = totalCents % installments;
  return Array.from(
    { length: installments },
    (_, index) => base + (index < remainder ? 1 : 0),
  );
}

/** "YYYY-MM-DD" + N meses de calendário (dia limitado ao fim do mês alvo). */
export function addMonthsToDateKey(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Entrada em centavos sobre o setup elegível (já com o desconto da proposta,
 * ANTES do desconto Pix). null = sem entrada. Lança se a entrada for inválida:
 * nunca negativa, nunca maior que o elegível.
 */
export function downPaymentCents(
  terms: CommercialTermsV2 | null | undefined,
  eligibleSetupCents: number,
): number | null {
  const dp = terms?.downPayment;
  if (!dp || dp.mode === "NONE") return null;
  if (eligibleSetupCents <= 0) {
    throw new InitialChargeError(
      "A entrada exige valor de setup/avulso na proposta",
    );
  }
  const cents =
    dp.mode === "FIXED"
      ? dp.fixedCents
      : Math.round((eligibleSetupCents * dp.percentBps) / 10_000);
  if (!Number.isSafeInteger(cents) || cents < 1) {
    throw new InitialChargeError("A entrada deve ser maior que zero");
  }
  if (cents > eligibleSetupCents) {
    throw new InitialChargeError(
      "A entrada não pode ser maior que o valor elegível da proposta",
    );
  }
  if (cents < eligibleSetupCents && dp.balanceDueDays == null) {
    throw new InitialChargeError(
      "Informe em quantos dias vence o saldo da entrada",
    );
  }
  return cents;
}

/** Valida a configuração de entrada contra os itens (usado ao salvar a proposta). */
export function assertDownPaymentFeasible(
  items: ProposalItem[],
  discountPercent: number | null | undefined,
  terms: CommercialTermsV2 | null | undefined,
): void {
  const { setupNet } = splitProposalAmounts(items, discountPercent);
  downPaymentCents(terms, toCents(setupNet));
}

export function resolveInitialCharge(
  snapshot: AcceptedBillingSnapshot,
  paymentMethod: string | null | undefined,
  ctx: { now: Date; timeZone: string; title: string },
): InitialChargeResolution {
  const amounts = splitProposalAmounts(
    snapshot.items,
    snapshot.discountPercent,
  );
  const setupCents = toCents(amounts.setupNet);
  if (setupCents <= 0) return { kind: "NONE" };

  const terms = snapshot.commercialTermsSnapshot;
  const entry = downPaymentCents(terms, setupCents);
  const bps = pixDiscountBpsFor(terms, paymentMethod);
  const installmentCount = Math.max(snapshot.setupInstallmentCount ?? 1, 1);
  const cadenceMonths = Math.max(
    snapshot.setupInstallmentCadenceMonths ?? 1,
    1,
  );

  // O desconto Pix incide sobre o TOTAL e as partes são derivadas dele: a soma
  // das cobranças é exatamente o setup (com desconto), sem sobra de centavo.
  const setupFinal = applyDiscountBps(setupCents, bps);
  const todayKey = dateKeyInTimeZone(ctx.now, ctx.timeZone);
  const asDue = (key: string) => new Date(`${key}T00:00:00.000Z`);

  const title = ctx.title.trim();
  const base = amounts.hasRecurring ? `${title} — Implantação` : title;
  const partLabel = (k: number, n: number) => ` — Parcela ${k}/${n}`;

  let amountCents: number;
  let description: string;
  let kind: InitialChargeComponent["kind"] = "SETUP";
  const followUps: InitialChargeFollowUp[] = [];

  if (entry == null) {
    if (installmentCount === 1) {
      amountCents = setupFinal;
      description = base;
    } else {
      // Setup parcelado (plano v2): a inicial é a 1ª parcela; as demais seguem
      // a cadência do plano a partir da data do aceite/assinatura.
      const parts = distributeCents(setupFinal, installmentCount);
      amountCents = parts[0];
      description = base + partLabel(1, installmentCount);
      for (let k = 1; k < installmentCount; k++) {
        followUps.push({
          sequence: k,
          amountCents: parts[k],
          dueAt: asDue(addMonthsToDateKey(todayKey, k * cadenceMonths)),
          description: base + partLabel(k + 1, installmentCount),
        });
      }
    }
  } else {
    kind = "DOWN_PAYMENT";
    amountCents = applyDiscountBps(entry, bps);
    description = amounts.hasRecurring
      ? `${base} — Entrada`
      : `${title} — Entrada`;
    const balanceTotal = setupFinal - amountCents;
    if (balanceTotal > 0) {
      const dp = terms?.downPayment;
      const dueDays =
        dp && dp.mode !== "NONE" ? (dp.balanceDueDays ?? null) : null;
      if (dueDays == null) {
        throw new InitialChargeError(
          "Informe em quantos dias vence o saldo da entrada",
        );
      }
      // Saldo: uma cobrança, ou em N parcelas quando o setup é parcelado
      // (a 1ª vence no prazo do saldo; as demais, uma cadência depois).
      const firstKey = addDaysToDateKey(todayKey, dueDays);
      const parts = distributeCents(balanceTotal, installmentCount);
      parts.forEach((cents, k) => {
        followUps.push({
          sequence: k + 1,
          amountCents: cents,
          dueAt: asDue(addMonthsToDateKey(firstKey, k * cadenceMonths)),
          description:
            installmentCount === 1
              ? `${title} — Saldo`.slice(0, 200)
              : `${title} — Saldo${partLabel(k + 1, installmentCount)}`,
        });
      });
    }
  }
  if (amountCents <= 0) return { kind: "NONE" };

  return {
    kind: "INITIAL_CHARGE",
    moment: amounts.hasRecurring ? "SIGNATURE" : "ACCEPTANCE",
    amountCents,
    components: [{ kind, cents: amountCents }],
    dueAt: asDue(addDaysToDateKey(todayKey, INITIAL_CHARGE_DUE_DAYS)),
    description: description.slice(0, 200),
    followUps: followUps.map((f) => ({
      ...f,
      description: f.description.slice(0, 200),
    })),
  };
}

/**
 * Valor da mensalidade (1ª ocorrência do motor recorrente) em centavos, com o
 * desconto Pix só quando o método é Pix. 0 = proposta sem item recorrente.
 */
export function resolveRecurringAmountCents(
  snapshot: AcceptedBillingSnapshot,
  paymentMethod: string | null | undefined,
): number {
  const amounts = splitProposalAmounts(
    snapshot.items,
    snapshot.discountPercent,
  );
  if (!amounts.hasRecurring) return 0;
  return applyDiscountBps(
    toCents(amounts.recurringNet),
    pixDiscountBpsFor(snapshot.commercialTermsSnapshot, paymentMethod),
  );
}
