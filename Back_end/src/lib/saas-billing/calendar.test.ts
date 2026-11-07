import { describe, expect, it } from "vitest";
import {
  addCivilDays,
  addCivilMonths,
  commercialDate,
  commercialMidnight,
} from "./calendar";
import { resolveSaasBillingMode } from "./mode";
import {
  firstPeriod,
  nextPeriod,
  periodAt,
  periodIndexOf,
  anchorFromFirstStart,
} from "./periods";

const iso = (d: Date) => d.toISOString();

describe("calendário comercial (America/Sao_Paulo, D27)", () => {
  it("o dia comercial vira à meia-noite de São Paulo, não à de UTC", () => {
    // 02:59Z ainda é o dia anterior em São Paulo (UTC-3); 03:00Z já é o novo.
    expect(commercialDate(new Date("2032-01-10T02:59:59.999Z"))).toEqual({
      year: 2032,
      month: 1,
      day: 9,
    });
    expect(commercialDate(new Date("2032-01-10T03:00:00.000Z"))).toEqual({
      year: 2032,
      month: 1,
      day: 10,
    });
  });

  it("a meia-noite comercial é um instante UTC e ida e volta fecha", () => {
    const midnight = commercialMidnight({ year: 2032, month: 1, day: 10 });
    expect(iso(midnight)).toBe("2032-01-10T03:00:00.000Z");
    expect(commercialDate(midnight)).toEqual({ year: 2032, month: 1, day: 10 });
  });

  it("soma dias e meses com corte no fim do mês curto", () => {
    expect(addCivilDays({ year: 2032, month: 2, day: 28 }, 2)).toEqual({
      year: 2032,
      month: 3,
      day: 1,
    });
    expect(addCivilMonths({ year: 2031, month: 1, day: 31 }, 1)).toEqual({
      year: 2031,
      month: 2,
      day: 28,
    });
  });

  it("rejeita instante inválido", () => {
    expect(() => commercialDate(new Date("x"))).toThrow(RangeError);
  });
});

describe("períodos de cobrança", () => {
  it("o primeiro período começa na meia-noite comercial do dia do pedido", () => {
    const period = firstPeriod(new Date("2032-01-10T15:00:00Z"), "monthly");
    expect(iso(period.start)).toBe("2032-01-10T03:00:00.000Z");
    expect(iso(period.end)).toBe("2032-02-10T03:00:00.000Z");
    expect(period.index).toBe(0);
  });

  it("pedido às 01:00Z de 11/01 ainda é dia 10 em São Paulo", () => {
    const period = firstPeriod(new Date("2032-01-11T01:00:00Z"), "monthly");
    expect(iso(period.start)).toBe("2032-01-10T03:00:00.000Z");
  });

  it("dia 31 não desloca a série: 31/01 → 29/02 → 31/03 → 30/04 (bissexto)", () => {
    const anchor = { year: 2032, month: 1, day: 31 };
    const ends = [0, 1, 2, 3].map((i) =>
      commercialDate(periodAt(anchor, "monthly", i).end),
    );
    expect(ends).toEqual([
      { year: 2032, month: 2, day: 29 },
      { year: 2032, month: 3, day: 31 },
      { year: 2032, month: 4, day: 30 },
      { year: 2032, month: 5, day: 31 },
    ]);
  });

  it("anual com âncora em 29/02 volta ao dia 29 em ano bissexto", () => {
    const anchor = { year: 2032, month: 2, day: 29 };
    expect(commercialDate(periodAt(anchor, "yearly", 0).end)).toEqual({
      year: 2033,
      month: 2,
      day: 28,
    });
    expect(commercialDate(periodAt(anchor, "yearly", 3).end)).toEqual({
      year: 2036,
      month: 2,
      day: 29,
    });
  });

  it("períodos consecutivos se encostam, sem buraco nem sobreposição", () => {
    const anchor = { year: 2032, month: 1, day: 31 };
    for (let i = 0; i < 24; i += 1) {
      expect(periodAt(anchor, "monthly", i).end.getTime()).toBe(
        periodAt(anchor, "monthly", i + 1).start.getTime(),
      );
    }
  });

  it("o próximo período sai da âncora, não do fim anterior", () => {
    const first = firstPeriod(new Date("2032-01-31T15:00:00Z"), "monthly");
    const second = nextPeriod(first.anchor, "monthly", first.start);
    const third = nextPeriod(first.anchor, "monthly", second.start);
    expect(commercialDate(second.start)).toEqual({
      year: 2032,
      month: 2,
      day: 29,
    });
    expect(commercialDate(second.end)).toEqual({
      year: 2032,
      month: 3,
      day: 31,
    });
    expect(commercialDate(third.start)).toEqual({
      year: 2032,
      month: 3,
      day: 31,
    });
    expect(commercialDate(third.end)).toEqual({
      year: 2032,
      month: 4,
      day: 30,
    });
  });

  it("recusa início de período fora da série", () => {
    const anchor = anchorFromFirstStart(new Date("2032-01-10T03:00:00Z"));
    expect(() =>
      periodIndexOf(anchor, "monthly", new Date("2032-01-15T03:00:00Z")),
    ).toThrow(RangeError);
    expect(() =>
      periodIndexOf(anchor, "yearly", new Date("2032-02-10T03:00:00Z")),
    ).toThrow(RangeError);
  });

  it("não há período proporcional: duração é sempre o ciclo inteiro", () => {
    const anchor = { year: 2032, month: 1, day: 10 };
    expect(commercialDate(periodAt(anchor, "yearly", 0).end)).toEqual({
      year: 2033,
      month: 1,
      day: 10,
    });
  });
});

describe("modo de cobrança SaaS", () => {
  it("ausente, vazio, desconhecido ou live contam como desligado", () => {
    expect(resolveSaasBillingMode({})).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "" })).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "live" })).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "1" })).toBe("off");
  });

  it("simulated liga só fora de produção", () => {
    expect(
      resolveSaasBillingMode({
        SAAS_BILLING_MODE: " Simulated ",
        NODE_ENV: "test",
      }),
    ).toBe("simulated");
    expect(
      resolveSaasBillingMode({
        SAAS_BILLING_MODE: "simulated",
        NODE_ENV: "production",
      }),
    ).toBe("off");
  });
});
