import { describe, expect, it } from "vitest";
import {
  campaignOf,
  describeCampaign,
  quoteCommission,
  type AffiliateCampaign,
} from "./commission";

const pct = (bps: number, months: number | null): AffiliateCampaign => ({
  type: "PERCENT",
  bps,
  fixedCents: null,
  months,
});
const fixo = (cents: number, months: number | null): AffiliateCampaign => ({
  type: "FIXED",
  bps: null,
  fixedCents: cents,
  months,
});

describe("quoteCommission (Feature-047)", () => {
  it("10% por 3 mensalidades, plano mensal de R$ 100: R$ 10 nas 3 primeiras, nada na 4ª", () => {
    const valores = [0, 1, 2, 3].map(
      (ja) =>
        quoteCommission({
          campaign: pct(1000, 3),
          chargeAmountCents: 10_000,
          cycle: "monthly",
          monthsAlreadyCommissioned: ja,
        }).amountCents,
    );
    expect(valores).toEqual([1000, 1000, 1000, 0]);
  });

  it("plano anual paga o equivalente mensal × meses (10% por 3 de R$ 1.200 = R$ 30)", () => {
    const q = quoteCommission({
      campaign: pct(1000, 3),
      chargeAmountCents: 120_000,
      cycle: "yearly",
      monthsAlreadyCommissioned: 0,
    });
    expect(q).toEqual({
      amountCents: 3000,
      monthsCommissioned: 3,
      installmentFrom: 1,
    });
  });

  it("12 mensalidades no anual: o ano todo de uma vez; renovação não comissiona mais", () => {
    const primeira = quoteCommission({
      campaign: pct(1000, 12),
      chargeAmountCents: 120_000,
      cycle: "yearly",
      monthsAlreadyCommissioned: 0,
    });
    expect(primeira.amountCents).toBe(12_000);
    expect(primeira.monthsCommissioned).toBe(12);
    const renovacao = quoteCommission({
      campaign: pct(1000, 12),
      chargeAmountCents: 120_000,
      cycle: "yearly",
      monthsAlreadyCommissioned: 12,
    });
    expect(renovacao.amountCents).toBe(0);
  });

  it("anual com campanha maior que um ano comissiona só o que falta", () => {
    const q = quoteCommission({
      campaign: pct(1000, 18),
      chargeAmountCents: 120_000,
      cycle: "yearly",
      monthsAlreadyCommissioned: 12,
    });
    expect(q).toEqual({
      amountCents: 6000,
      monthsCommissioned: 6,
      installmentFrom: 13,
    });
  });

  it("enquanto for cliente: sempre comissiona", () => {
    const q = quoteCommission({
      campaign: pct(500, null),
      chargeAmountCents: 10_000,
      cycle: "monthly",
      monthsAlreadyCommissioned: 240,
    });
    expect(q.amountCents).toBe(500);
  });

  it("valor fixo por mensalidade, mensal e anual", () => {
    expect(
      quoteCommission({
        campaign: fixo(5000, 3),
        chargeAmountCents: 10_000,
        cycle: "monthly",
        monthsAlreadyCommissioned: 0,
      }).amountCents,
    ).toBe(5000);
    expect(
      quoteCommission({
        campaign: fixo(5000, 3),
        chargeAmountCents: 120_000,
        cycle: "yearly",
        monthsAlreadyCommissioned: 1,
      }).amountCents,
    ).toBe(10_000); // faltavam 2 mensalidades
  });

  it("cobrança zerada, campanha sem valor ou valor inválido não geram comissão", () => {
    const base = { cycle: "monthly" as const, monthsAlreadyCommissioned: 0 };
    expect(
      quoteCommission({ ...base, campaign: pct(1000, 1), chargeAmountCents: 0 })
        .amountCents,
    ).toBe(0);
    expect(
      quoteCommission({ ...base, campaign: pct(0, 1), chargeAmountCents: 100 })
        .amountCents,
    ).toBe(0);
    expect(
      quoteCommission({ ...base, campaign: fixo(0, 1), chargeAmountCents: 100 })
        .amountCents,
    ).toBe(0);
  });
});

describe("describeCampaign", () => {
  it("escreve a campanha em palavras", () => {
    expect(describeCampaign(pct(1000, 3))).toBe("10% por 3 mensalidades");
    expect(describeCampaign(pct(1050, 1))).toBe("10,5% na 1ª mensalidade");
    expect(describeCampaign(fixo(5000, null))).toBe(
      "R$ 50,00 enquanto for cliente",
    );
  });
});

describe("campaignOf — a campanha do afiliado vence o padrão do programa", () => {
  const code = {
    commissionType: "PERCENT" as const,
    commissionBps: 1000,
    commissionFixedCents: null,
    commissionMonths: 3,
  };
  it("percentual do afiliado vale mesmo com padrão no programa", () => {
    expect(campaignOf(code, 500).bps).toBe(1000);
  });
  it("sem percentual próprio, usa o padrão do programa", () => {
    expect(campaignOf({ ...code, commissionBps: null }, 500).bps).toBe(500);
  });
});
