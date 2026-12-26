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
import {
  PROFILE_FIELDS,
  type AgreementProfile,
} from "@backend/lib/saas-agreements/profile";
import { maskCnpj } from "@backend/lib/shared/masks";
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
  /** Só na criação: começar em negociação, sem aceitar adesões. */
  negotiating: boolean;
  profile: Record<keyof AgreementProfile, string>;
}

const EMPTY_PROFILE = Object.fromEntries(
  PROFILE_FIELDS.map((f) => [f, ""]),
) as ConvenioForm["profile"];

export const EMPTY_FORM: ConvenioForm = {
  code: "",
  partnerName: "",
  on: {
    trial: true,
    discount: true,
    oab: true,
    cpf: false,
    plans: false,
    audience: false,
  },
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
  negotiating: false,
  profile: EMPTY_PROFILE,
};

export function formFromAgreement(row: AdminAgreementDTO): ConvenioForm {
  const form: ConvenioForm = {
    ...EMPTY_FORM,
    code: row.code,
    partnerName: row.partnerName,
    on: {
      trial: false,
      discount: false,
      oab: false,
      cpf: false,
      plans: false,
      audience: false,
    },
    approvalMode: row.approvalMode,
    validFrom: toSaoPauloInput(row.validFrom),
    validUntil: toSaoPauloInput(row.validUntil),
    usageLimit: row.usageLimit === null ? "" : String(row.usageLimit),
    negotiating: row.status === "NEGOTIATION",
    profile: Object.fromEntries(
      PROFILE_FIELDS.map((f) => [f, row.profile[f] ?? ""]),
    ) as ConvenioForm["profile"],
  };
  form.profile.cnpj = maskCnpj(form.profile.cnpj);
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
  if (form.on.audience) rules.push({ type: "audience", who: "new" });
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
    ...(creating
      ? {
          code: form.code.trim(),
          status: form.negotiating ? "NEGOTIATION" : "ACTIVE",
        }
      : {}),
    // Vazio vira nulo no servidor, que também confere CNPJ, e-mail e site.
    profile: form.profile,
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
  audience: () => "Só clientes novos",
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

/**
 * Link de adesão: com dias grátis, o do teste; só com desconto, o de assinar,
 * que abre no primeiro plano e ciclo aceitos. O servidor confere tudo de novo.
 */
export function joinPath(
  row: Pick<AdminAgreementDTO, "code" | "rules">,
): string {
  if (row.rules.some((r) => r.type === "trial")) {
    return `/testar?${new URLSearchParams({ produto: "erp_juridico", convenio: row.code })}`;
  }
  const plans = row.rules.find((r) => r.type === "plans");
  const pack = plans?.packages[0] ?? "plus";
  return `/assinar?${new URLSearchParams({
    produto: "erp_juridico",
    plano: pack === "free" ? "basic" : pack,
    ciclo: plans?.cycles[0] ?? "monthly",
    cupom: row.code,
  })}`;
}

const plain = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Busca por nome ou código, sem diferença de acento ou maiúscula. */
export function matchesSearch(
  row: Pick<AdminAgreementDTO, "code" | "partnerName">,
  search: string,
): boolean {
  return plain(`${row.partnerName} ${row.code}`).includes(plain(search.trim()));
}
