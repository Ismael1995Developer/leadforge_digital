import { describe, expect, it } from "vitest";
import { agreementCreateSchema } from "@backend/lib/saas-agreements/validation";
import {
  bodyFromForm,
  joinPath,
  matchesSearch,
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
      on: {
        trial: false,
        discount: true,
        oab: false,
        cpf: true,
        plans: true,
        audience: true,
      },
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
      status: "ACTIVE",
      profile: {},
    };
    expect(rulesFromForm(formFromAgreement(row as never))).toEqual(rules);
    expect(describeRules(row, { plus: "Profissional" })).toEqual([
      row.discount,
      "CPF",
      "Só clientes novos",
      "Desconto só em: Profissional, anual",
    ]);
  });

  it("dados da instituição: vazio vira nulo e o CNPJ perde a máscara", () => {
    const body = bodyFromForm(
      {
        ...form,
        negotiating: true,
        profile: {
          ...form.profile,
          category: "association",
          cnpj: "11.222.333/0001-81",
        },
      },
      true,
    );
    const parsed = agreementCreateSchema.parse(body);
    expect(parsed.status).toBe("NEGOTIATION");
    expect(parsed.profile).toMatchObject({
      category: "association",
      cnpj: "11222333000181",
      website: null,
      contactEmail: null,
    });
    // Editar não mexe na situação.
    expect(bodyFromForm(form, false)).not.toHaveProperty("status");
  });

  it("link: teste com dias grátis; assinar no plano aceito quando é só desconto", () => {
    const rules = rulesFromForm(form);
    expect(joinPath({ code: "ABC", rules })).toBe(
      "/testar?produto=erp_juridico&convenio=ABC",
    );
    expect(
      joinPath({
        code: "ABC",
        rules: [
          rules[1]!,
          { type: "plans", packages: ["free"], cycles: ["yearly"] },
        ],
      }),
    ).toBe("/assinar?produto=erp_juridico&plano=basic&ciclo=yearly&cupom=ABC");
  });

  it("busca sem diferença de acento ou maiúscula", () => {
    const row = { code: "CAARS", partnerName: "Caixa de Assistência" };
    expect(matchesSearch(row, " assistencia")).toBe(true);
    expect(matchesSearch(row, "caars")).toBe(true);
    expect(matchesSearch(row, "academia")).toBe(false);
  });
});
