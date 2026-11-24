import { describe, expect, it } from "vitest";
import { productAccess, type AccessFacts } from "./access";

const base: AccessFacts = {
  productKey: "erp_juridico",
  exempt: false,
  hasLivePaid: false,
  hasRefunded: false,
  provisionedWithoutTrial: false,
  everPaid: false,
  trialApplies: false,
};
const at = (over: Partial<AccessFacts>) => productAccess({ ...base, ...over });

describe("acesso do produto (048.5)", () => {
  it("escritório comum (com trial ou antigo) segue ativo", () => {
    expect(at({})).toBe("active");
    expect(at({ trialApplies: true })).toBe("active");
  });

  it("LegisPro nascido SEM trial e sem pagar fica aguardando o pagamento", () => {
    expect(at({ provisionedWithoutTrial: true })).toBe("awaiting_payment");
  });

  it("pagou, ou está no trial, ou é isento: não aguarda", () => {
    expect(at({ provisionedWithoutTrial: true, everPaid: true })).toBe(
      "active",
    );
    expect(at({ provisionedWithoutTrial: true, hasLivePaid: true })).toBe(
      "active",
    );
    expect(at({ provisionedWithoutTrial: true, exempt: true })).toBe("active");
    expect(at({ provisionedWithoutTrial: true, trialApplies: true })).toBe(
      "active",
    );
  });

  it("o Flow nunca fica aguardando pagamento (continua com o Free)", () => {
    expect(
      at({ productKey: "leadforge_flow", provisionedWithoutTrial: true }),
    ).toBe("active");
  });

  it("reembolsado e sem nova contratação: conta suspensa", () => {
    expect(at({ hasRefunded: true })).toBe("suspended_refund");
    expect(at({ hasRefunded: true, everPaid: true })).toBe("suspended_refund");
  });

  it("contratou de novo depois do reembolso: reativa", () => {
    expect(at({ hasRefunded: true, hasLivePaid: true })).toBe("active");
  });

  it("isenção vale mais que o reembolso (decisão do Master)", () => {
    expect(at({ hasRefunded: true, exempt: true })).toBe("active");
  });
});
