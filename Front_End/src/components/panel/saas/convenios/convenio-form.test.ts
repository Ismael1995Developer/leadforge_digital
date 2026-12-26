import { describe, expect, it } from "vitest";
import { agreementCreateSchema } from "@backend/lib/saas-agreements/validation";
import {
  bodyFromForm,
  describeRules,
  EMPTY_FORM,
  formFromAgreement,
  rulesFromForm,
} from "./convenio-form";

const form = {
  ...EMPTY_FORM,
  code: "PARCEIRO",
  partnerName: "Parceiro",
  percent: "25",
  ufs: ["RS"],
};

describe("formulário do convênio (Feature-078)", () => {
  it("gera um corpo que o servidor aceita", () => {
    const body = bodyFromForm(
      { ...form, validUntil: "2027-12-31T23:59" },
      true,
    );
    const parsed = agreementCreateSchema.parse(body);
    expect(parsed.rules).toEqual([
      { type: "trial", days: 30 },
      { type: "discount", discountType: "PERCENT", value: 25, months: 24 },
      { type: "oab", ufs: ["RS"] },
    ]);
    expect(parsed.validUntil).toBe("2028-01-01T02:59:00.000Z");
    expect(bodyFromForm(form, false)).not.toHaveProperty("code");
  });

  it("ida e volta mantém as regras, inclusive vitalício e valor fixo", () => {
    const rules = rulesFromForm({
      ...form,
      on: { trial: false, discount: true, oab: false, cpf: true, plans: true },
      discountType: "FIXED",
      fixed: "1.234,56",
      lifetime: true,
      packages: ["plus"],
      cycles: ["yearly"],
    });
    expect(rules[0]).toMatchObject({ value: 123456, months: null });
    const row = {
      code: "PARCEIRO",
      partnerName: "Parceiro",
      rules,
      discount: "R$ 1.234,56 de desconto enquanto durar o convênio",
      approvalMode: "auto" as const,
      validFrom: null,
      validUntil: null,
      usageLimit: null,
    };
    expect(rulesFromForm(formFromAgreement(row as never))).toEqual(rules);
    expect(describeRules(row, { plus: "Profissional" })).toEqual([
      row.discount,
      "CPF",
      "Desconto só em: Profissional, anual",
    ]);
  });
});
