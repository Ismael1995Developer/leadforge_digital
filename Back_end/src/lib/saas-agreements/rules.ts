/**
 * Regras dos convênios (Feature-078). PURO: sem banco, sem relógio, sem
 * segredo; o painel e o servidor usam o mesmo esquema.
 *
 * Um convênio é uma LISTA de regras tipadas, uma de cada tipo:
 * - benefícios: `trial` (dias grátis) e `discount` (desconto recorrente);
 * - exigências: `oab` (número + UF aceita) e `cpf`;
 * - limites: `plans` (pacotes e ciclos em que o desconto vale) e `audience`
 *   (só organização que nunca pagou o LegisPro, Feature-079).
 *
 * Convênio novo ou combinação nova é só cadastro no painel. Tipo inédito:
 * acrescente o esquema aqui, a leitura em `agreementTerms`/`requirementsOf` e
 * o campo no formulário do painel.
 */

import { z } from "zod";

import { BR_UF_CODES } from "../prospect/scrape/br-locations";
import { discountFor } from "../saas-coupons/evaluate";
import { TRIAL_MAX_DAYS, TRIAL_MIN_DAYS } from "../saas-catalog/trial-days";

export const AGREEMENT_PACKAGES = ["free", "plus", "premium"] as const;
export const AGREEMENT_CYCLES = ["monthly", "yearly"] as const;
export type AgreementCycle = (typeof AGREEMENT_CYCLES)[number];
export const DISCOUNT_MAX_MONTHS = 120;

const trialRule = z
  .object({
    type: z.literal("trial"),
    days: z.number().int().min(TRIAL_MIN_DAYS).max(TRIAL_MAX_DAYS),
  })
  .strict();

const discountRule = z
  .object({
    type: z.literal("discount"),
    discountType: z.enum(["PERCENT", "FIXED"]),
    /** PERCENT: 1 a 90. FIXED: centavos. */
    value: z.number().int().min(1).max(10_000_000),
    /** Meses de desconto; `null` = vitalício, enquanto o convênio durar. */
    months: z.number().int().min(1).max(DISCOUNT_MAX_MONTHS).nullable(),
  })
  .strict();

const oabRule = z
  .object({
    type: z.literal("oab"),
    ufs: z.array(z.enum(BR_UF_CODES)).min(1).max(BR_UF_CODES.length),
  })
  .strict();

const cpfRule = z.object({ type: z.literal("cpf") }).strict();

/** Lista vazia = todos. */
const plansRule = z
  .object({
    type: z.literal("plans"),
    packages: z.array(z.enum(AGREEMENT_PACKAGES)).max(3),
    cycles: z.array(z.enum(AGREEMENT_CYCLES)).max(2),
  })
  .strict();

/** Feature-079. Sem a regra, vale para clientes novos e atuais. */
const audienceRule = z
  .object({ type: z.literal("audience"), who: z.literal("new") })
  .strict();

export const agreementRuleSchema = z.discriminatedUnion("type", [
  trialRule,
  discountRule,
  oabRule,
  cpfRule,
  plansRule,
  audienceRule,
]);
export type AgreementRule = z.infer<typeof agreementRuleSchema>;
export type AgreementRuleType = AgreementRule["type"];

export const agreementRulesSchema = z
  .array(agreementRuleSchema)
  .min(1, "Inclua ao menos uma regra.")
  .max(10)
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.forEach((rule, i) => {
      if (seen.has(rule.type)) {
        ctx.addIssue({
          code: "custom",
          path: [i],
          message: "Cada tipo de regra entra uma vez só.",
        });
      }
      seen.add(rule.type);
      if (
        rule.type === "discount" &&
        rule.discountType === "PERCENT" &&
        rule.value > 90
      ) {
        ctx.addIssue({
          code: "custom",
          path: [i, "value"],
          message: "O percentual vai de 1 a 90.",
        });
      }
    });
    if (!seen.has("trial") && !seen.has("discount")) {
      ctx.addIssue({
        code: "custom",
        message: "O convênio precisa dar dias grátis ou desconto.",
      });
    }
    if (seen.has("plans") && !seen.has("discount")) {
      ctx.addIssue({
        code: "custom",
        message: "O limite de planos só vale junto com desconto.",
      });
    }
  });

/** Condições de uma adesão, congeladas em `terms`. */
export interface AgreementTerms {
  trialDays: number | null;
  discount: {
    discountType: "PERCENT" | "FIXED";
    value: number;
    months: number | null;
  } | null;
  plans: { packages: string[]; cycles: string[] };
}

export interface AgreementRequirements {
  /** UFs aceitas; `null` = o convênio não pede OAB. */
  oabUfs: readonly string[] | null;
  cpf: boolean;
}

function pick<T extends AgreementRuleType>(
  rules: readonly AgreementRule[],
  type: T,
): Extract<AgreementRule, { type: T }> | null {
  return (
    (rules.find((r) => r.type === type) as
      Extract<AgreementRule, { type: T }> | undefined) ?? null
  );
}

export function agreementTerms(
  rules: readonly AgreementRule[],
): AgreementTerms {
  const discount = pick(rules, "discount");
  const plans = pick(rules, "plans");
  return {
    trialDays: pick(rules, "trial")?.days ?? null,
    discount: discount
      ? {
          discountType: discount.discountType,
          value: discount.value,
          months: discount.months,
        }
      : null,
    plans: { packages: plans?.packages ?? [], cycles: plans?.cycles ?? [] },
  };
}

export function requirementsOf(
  rules: readonly AgreementRule[],
): AgreementRequirements {
  return {
    oabUfs: pick(rules, "oab")?.ufs ?? null,
    cpf: pick(rules, "cpf") !== null,
  };
}

/** O convênio aceita só quem nunca pagou o LegisPro? */
export const newCustomersOnly = (rules: readonly AgreementRule[]): boolean =>
  pick(rules, "audience") !== null;

const termsSchema = z.object({
  trialDays: z.number().int().nullable(),
  discount: z
    .object({
      discountType: z.enum(["PERCENT", "FIXED"]),
      value: z.number().int().min(1),
      months: z.number().int().min(1).nullable(),
    })
    .nullable(),
  plans: z.object({
    packages: z.array(z.string()),
    cycles: z.array(z.string()),
  }),
});

/** `terms` gravado → tipo. Inválido lança: nunca vira "sem desconto" calado. */
export function parseTerms(raw: unknown): AgreementTerms {
  return termsSchema.parse(raw);
}

export const cycleMonths = (cycle: string): number =>
  cycle === "yearly" ? 12 : 1;

/**
 * Desconto do convênio nesta cobrança, em centavos. A duração é em MESES: a
 * cobrança mensal consome 1 e a anual 12. A última é concedida inteira
 * enquanto sobrar algum mês (18 meses no anual = 2 cobranças).
 */
export function agreementDiscountCents(
  terms: AgreementTerms,
  ctx: {
    packageCode: string;
    billingCycle: string;
    baseCents: number;
    usedMonths: number;
  },
): number {
  const d = terms.discount;
  if (!d) return 0;
  const { packages, cycles } = terms.plans;
  if (packages.length > 0 && !packages.includes(ctx.packageCode)) return 0;
  if (cycles.length > 0 && !cycles.includes(ctx.billingCycle)) return 0;
  if (d.months !== null && ctx.usedMonths >= d.months) return 0;
  return discountFor(d.discountType, d.value, ctx.baseCents);
}

/**
 * Quantas cobranças deste ciclo ainda terão desconto, contando a próxima.
 * `null` = sem prazo. Mesma conta de `agreementDiscountCents` (Feature-079).
 */
export function agreementChargesLeft(
  terms: AgreementTerms,
  billingCycle: string,
  usedMonths: number,
): number | null {
  const months = terms.discount?.months ?? null;
  if (months === null) return null;
  return Math.max(
    0,
    Math.ceil((months - usedMonths) / cycleMonths(billingCycle)),
  );
}

/** Texto curto do desconto para o cliente e para o painel. */
export function describeDiscount(terms: AgreementTerms): string | null {
  const d = terms.discount;
  if (!d) return null;
  const amount =
    d.discountType === "PERCENT"
      ? `${d.value}%`
      : (d.value / 100).toLocaleString("pt-BR", {
          style: "currency",
          currency: "BRL",
        });
  const time =
    d.months === null
      ? "enquanto durar o convênio"
      : `por ${d.months} ${d.months === 1 ? "mês" : "meses"}`;
  return `${amount} de desconto ${time}`;
}
