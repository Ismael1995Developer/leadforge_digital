import { describe, it, expect } from "vitest";
import { isDueForRenewal, computeRenewalAmount } from "./renovacao";
import type { RenewableContract } from "./renovacao";

function contract(overrides: Partial<RenewableContract>): RenewableContract {
  return {
    autoRenew: true,
    status: "SIGNED",
    endDate: new Date("2026-08-01T00:00:00.000Z"),
    ...overrides,
  };
}

const today = new Date("2026-07-22T00:00:00.000Z");

describe("isDueForRenewal", () => {
  it("false quando autoRenew está desligado", () => {
    expect(isDueForRenewal(contract({ autoRenew: false }), today)).toBe(false);
  });

  it("false quando o contrato não está assinado", () => {
    expect(isDueForRenewal(contract({ status: "SENT" }), today)).toBe(false);
    expect(isDueForRenewal(contract({ status: "DRAFT" }), today)).toBe(false);
    expect(isDueForRenewal(contract({ status: "CANCELLED" }), today)).toBe(
      false,
    );
  });

  it("false quando o vencimento está fora da janela de antecedência", () => {
    const farEndDate = new Date("2026-12-01T00:00:00.000Z");
    expect(isDueForRenewal(contract({ endDate: farEndDate }), today)).toBe(
      false,
    );
  });

  it("true quando o vencimento está dentro da janela de antecedência", () => {
    const soonEndDate = new Date("2026-07-25T00:00:00.000Z");
    expect(isDueForRenewal(contract({ endDate: soonEndDate }), today)).toBe(
      true,
    );
  });

  it("true quando o vencimento já passou", () => {
    const pastEndDate = new Date("2026-07-01T00:00:00.000Z");
    expect(isDueForRenewal(contract({ endDate: pastEndDate }), today)).toBe(
      true,
    );
  });

  it("depois de avançar o endDate um ciclo inteiro, deixa de estar due (auto-guarda)", () => {
    const dueNow = contract({ endDate: new Date("2026-07-25T00:00:00.000Z") });
    expect(isDueForRenewal(dueNow, today)).toBe(true);
    const renewed = {
      ...dueNow,
      endDate: new Date("2027-07-25T00:00:00.000Z"),
    };
    expect(isDueForRenewal(renewed, today)).toBe(false);
  });
});

describe("computeRenewalAmount", () => {
  it("sem reajuste configurado, mantém o valor atual", () => {
    expect(computeRenewalAmount(1000, null)).toBe(1000);
    expect(computeRenewalAmount(1000, undefined)).toBe(1000);
    expect(computeRenewalAmount(1000, 0)).toBe(1000);
  });

  it("aplica reajuste percentual positivo", () => {
    expect(computeRenewalAmount(1000, 10)).toBe(1100);
  });

  it("aplica reajuste percentual negativo (desconto na renovação)", () => {
    expect(computeRenewalAmount(1000, -10)).toBe(900);
  });

  it("arredonda em centavos", () => {
    expect(computeRenewalAmount(333.33, 7.5)).toBeCloseTo(358.33, 2);
  });
});
