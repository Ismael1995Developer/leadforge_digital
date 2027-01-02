import { describe, expect, it } from "vitest";
import {
  endFromOccurrences,
  isAfterEnd,
  occurrencePosition,
} from "./recurrence-end";
import { createInvoiceSchema, updateInvoiceSchema } from "./validation";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);

describe("fim da série por parcelas", () => {
  it.each([
    ["mensal", "MONTHLY", "2027-01-10", 3, "2027-03-31"],
    ["sem cadência = mensal", null, "2027-01-10", 2, "2027-02-28"],
    ["dia 31 no mês curto", "MONTHLY", "2027-01-31", 2, "2027-02-28"],
    ["vira o ano", "MONTHLY", "2027-11-05", 4, "2028-02-29"],
    ["trimestral", "QUARTERLY", "2027-01-10", 4, "2027-10-31"],
    ["anual", "YEARLY", "2027-06-10", 3, "2029-06-30"],
  ] as const)("%s", (_n, cadence, due, max, expected) => {
    expect(
      iso(endFromOccurrences({ due: d(due), position: 1, cadence, max })),
    ).toBe(expected);
  });

  it("contar do meio da série dá o mesmo fim que contar da primeira", () => {
    const position = occurrencePosition(
      d("2027-01-31"),
      d("2027-04-30"),
      "MONTHLY",
    );
    expect(position).toBe(4);
    expect(
      iso(
        endFromOccurrences({
          due: d("2027-04-30"),
          position,
          cadence: "MONTHLY",
          max: 6,
        }),
      ),
    ).toBe("2027-06-30");
  });

  it("o dia do fim ainda vale; depois dele, não; sem fim, nunca", () => {
    expect(isAfterEnd(d("2027-03-10"), d("2027-03-10"))).toBe(false);
    expect(isAfterEnd(d("2027-03-11"), d("2027-03-10"))).toBe(true);
    expect(isAfterEnd(d("2099-01-01"), null)).toBe(false);
  });
});

describe("validação do fim da série", () => {
  const base = {
    type: "PAYABLE",
    description: "Curso",
    amount: "100",
    dueDate: "2027-01-10",
    recurring: true,
  };
  const ok = (over: object) =>
    createInvoiceSchema.safeParse({ ...base, ...over }).success;

  it("aceita data ou parcelas, e nenhum dos dois", () => {
    expect(ok({})).toBe(true);
    expect(ok({ recurrenceEndDate: "2027-06-30" })).toBe(true);
    expect(ok({ recurrenceMaxOccurrences: "12" })).toBe(true);
    expect(ok({ recurrenceEndDate: "", recurrenceMaxOccurrences: "" })).toBe(
      true,
    );
  });

  it("recusa os dois juntos, título não recorrente e parcelas fora da faixa", () => {
    expect(
      ok({ recurrenceEndDate: "2027-06-30", recurrenceMaxOccurrences: 3 }),
    ).toBe(false);
    expect(ok({ recurring: false, recurrenceMaxOccurrences: 3 })).toBe(false);
    for (const n of [0, 1, 2.5, 361, "abc"])
      expect(ok({ recurrenceMaxOccurrences: n })).toBe(false);
  });

  it("na edição, null tira o fim e os dois juntos são recusados", () => {
    const cleared = updateInvoiceSchema.parse({ recurrenceEndDate: null });
    expect(cleared.recurrenceEndDate).toBeNull();
    expect(
      updateInvoiceSchema.safeParse({
        recurrenceEndDate: "2027-06-30",
        recurrenceMaxOccurrences: 3,
      }).success,
    ).toBe(false);
  });
});
