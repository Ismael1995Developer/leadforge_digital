/**
 * Formulário do convênio ↔ lista de regras (Feature-078). PURO. Cada tipo de
 * regra é um bloco que liga e desliga; o servidor valida com o mesmo esquema.
 */

import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import type { AdminAgreementDTO } from "@backend/lib/saas-agreements/admin";
import type {
  AgreementRule,
  AgreementRuleType,
} from "@backend/lib/saas-agreements/rules";
import { fromSaoPauloInput, toSaoPauloInput } from "../dates";

export interface ConvenioForm {
  code: string;
  partnerName: string;
  on: Record<AgreementRuleType, boolean>;
  trialDays: string;
  discountType: "PERCENT" | "FIXED";
  percent: string;
  fixed: string;
  lifetime: boolean;
  months: string;
  ufs: string[];
  packages: string[];
  cycles: string[];
  approvalMode: "auto" | "discount_after_approval";
  validFrom: string;
  validUntil: string;
  usageLimit: string;
}

export const EMPTY_FORM: ConvenioForm = {
  code: "",
  partnerName: "",
  on: { trial: true, discount: true, oab: true, cpf: false, plans: false },
  trialDays: "30",
  discountType: "PERCENT",
  percent: "",
  fixed: "",
  lifetime: false,
  months: "24",
  ufs: [],
  packages: [],
  cycles: [],
  approvalMode: "discount_after_approval",
  validFrom: "",
  validUntil: "",
  usageLimit: "",
};

export function formFromAgreement(row: AdminAgreementDTO): ConvenioForm {
  const form: ConvenioForm = {
    ...EMPTY_FORM,
    code: row.code,
    partnerName: row.partnerName,
    on: { trial: false, discount: false, oab: false, cpf: false, plans: false },
    approvalMode: row.approvalMode,
    validFrom: toSaoPauloInput(row.validFrom),
    validUntil: toSaoPauloInput(row.validUntil),
    usageLimit: row.usageLimit === null ? "" : String(row.usageLimit),
  };
  for (const rule of row.rules) {
    form.on[rule.type] = true;
    if (rule.type === "trial") form.trialDays = String(rule.days);
    if (rule.type === "discount") {
      form.discountType = rule.discountType;
      if (rule.discountType === "PERCENT") form.percent = String(rule.value);
      else form.fixed = formatCurrencyValue(rule.value / 100);
      form.lifetime = rule.months === null;
      if (rule.months !== null) form.months = String(rule.months);
    }
    if (rule.type === "oab") form.ufs = [...rule.ufs];
    if (rule.type === "plans") {
      form.packages = [...rule.packages];
      form.cycles = [...rule.cycles];
    }
  }
  return form;
}

export function rulesFromForm(form: ConvenioForm): AgreementRule[] {
  const rules: AgreementRule[] = [];
  if (form.on.trial)
    rules.push({ type: "trial", days: Number(form.trialDays) });
  if (form.on.discount) {
    rules.push({
      type: "discount",
      discountType: form.discountType,
      value:
        form.discountType === "PERCENT"
          ? Number(form.percent)
          : Math.round(currencyToNumber(form.fixed) * 100),
      months: form.lifetime ? null : Number(form.months),
    });
  }
  if (form.on.oab) rules.push({ type: "oab", ufs: form.ufs });
  if (form.on.cpf) rules.push({ type: "cpf" });
  if (form.on.plans && form.on.discount) {
    rules.push({
      type: "plans",
      packages: form.packages as ("free" | "plus" | "premium")[],
      cycles: form.cycles as ("monthly" | "yearly")[],
    });
  }
  return rules;
}

/** Corpo da API. O código só vai na criação: depois ele não muda. */
export function bodyFromForm(form: ConvenioForm, creating: boolean) {
  return {
    ...(creating ? { code: form.code.trim() } : {}),
    partnerName: form.partnerName.trim(),
    rules: rulesFromForm(form),
    approvalMode: form.approvalMode,
    validFrom: fromSaoPauloInput(form.validFrom),
    validUntil: fromSaoPauloInput(form.validUntil),
    usageLimit: form.usageLimit.trim() ? Number(form.usageLimit) : null,
  };
}

const RULE_TEXT: {
  [T in AgreementRuleType]: (
    rule: Extract<AgreementRule, { type: T }>,
    packages: Record<string, string>,
  ) => string | null;
} = {
  trial: (r) => `${r.days} dias grátis`,
  // O texto do desconto vem pronto do servidor (`discount`).
  discount: () => null,
  oab: (r) =>
    r.ufs.length === 27 ? "OAB de qualquer estado" : `OAB: ${r.ufs.join(", ")}`,
  cpf: () => "CPF",
  plans: (r, names) => {
    const packs = r.packages.map((p) => names[p] ?? p);
    const cycles = r.cycles.map((c) => (c === "yearly" ? "anual" : "mensal"));
    const text = [...packs, ...cycles].join(", ");
    return text ? `Desconto só em: ${text}` : null;
  },
};

/** Resumo das regras em frases curtas, para o cartão. */
export function describeRules(
  row: Pick<AdminAgreementDTO, "rules" | "discount">,
  packages: Record<string, string>,
): string[] {
  const out = row.rules.flatMap((rule) => {
    const text = (
      RULE_TEXT[rule.type] as (
        r: AgreementRule,
        p: Record<string, string>,
      ) => string | null
    )(rule, packages);
    return text ? [text] : [];
  });
  return row.discount ? [row.discount, ...out] : out;
}
