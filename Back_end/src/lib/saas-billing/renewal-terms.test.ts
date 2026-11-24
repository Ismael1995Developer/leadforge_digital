import { describe, expect, it } from "vitest";
import { SUBSCRIPTION_TERMS_VERSION } from "./quote";
import {
  RENEWAL_REMINDER_DAYS,
  SAAS_RENEWAL_TERMS_VERSION,
  buildRenewalTerms,
} from "./renewal-terms";
import { DEFAULT_BILLING_POLICY, WITHDRAWAL_WINDOW_DAYS } from "./policy";

// 2026-12-10 12:00 UTC = 09:00 em São Paulo (mesmo dia comercial).
const NOW = new Date("2026-12-10T12:00:00Z");
const day = (iso: string) => iso.slice(0, 10);

describe("quadro de renovação (048.3)", () => {
  it("mensal: primeiro dia hoje, período até o mês seguinte, cobrança 7 dias antes", () => {
    const t = buildRenewalTerms("monthly", NOW);
    expect(day(t.firstChargeAt)).toBe("2026-12-10");
    expect(day(t.periodEndsAt)).toBe("2027-01-10");
    expect(day(t.renewalChargeAt)).toBe("2027-01-03");
    expect(t.renewalLeadDays).toBe(DEFAULT_BILLING_POLICY.renewalLeadDays);
  });

  it("anual: período de um ano", () => {
    const t = buildRenewalTerms("yearly", NOW);
    expect(day(t.periodEndsAt)).toBe("2027-12-10");
    expect(day(t.renewalChargeAt)).toBe("2027-12-03");
  });

  it("dia 31 não estoura o mês curto", () => {
    const t = buildRenewalTerms("monthly", new Date("2027-01-31T15:00:00Z"));
    expect(day(t.periodEndsAt)).toBe("2027-02-28");
  });

  it("os números vêm das regras reais, não de texto solto", () => {
    const t = buildRenewalTerms("monthly", NOW);
    expect(t.refund.windowDays).toBe(WITHDRAWAL_WINDOW_DAYS);
    expect(t.refund.proportionalAfterWindow).toBe(false);
    expect(t.refund.text).toContain(`${WITHDRAWAL_WINDOW_DAYS} primeiros dias`);
    expect(t.reminderDays).toBe(RENEWAL_REMINDER_DAYS);
    expect(t.nonPayment).toMatchObject({
      readOnlyFromDay: DEFAULT_BILLING_POLICY.readOnlyFromDay,
      suspendedFromDay: DEFAULT_BILLING_POLICY.suspendedFromDay,
    });
    expect(t.cancel).toMatch(/até o fim do período já pago/);
  });

  it("a versão do quadro faz parte da versão dos termos do consentimento", () => {
    expect(SUBSCRIPTION_TERMS_VERSION).toContain(SAAS_RENEWAL_TERMS_VERSION);
    expect(buildRenewalTerms("monthly", NOW).version).toBe(
      SAAS_RENEWAL_TERMS_VERSION,
    );
  });
});
