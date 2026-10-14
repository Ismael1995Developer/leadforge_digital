import { describe, expect, it } from "vitest";
import {
  assertLifecycleSeriesEditable,
  assertLifecycleSeriesPostponable,
  isLifecycleSeriesInvoice,
} from "./lifecycle-series-invoice";

const managed = {
  recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
  status: "PENDING",
  dueDate: "2026-11-23T00:00:00.000Z",
  recurring: true,
  recurrenceCadence: "MONTHLY",
};
const generic = { ...managed, recurrenceManagedBy: null };

describe("série do ciclo de vida — edição", () => {
  it("só a série gerida é protegida", () => {
    expect(isLifecycleSeriesInvoice(managed)).toBe(true);
    expect(isLifecycleSeriesInvoice(generic)).toBe(false);
    expect(() => assertLifecycleSeriesPostponable(generic)).not.toThrow();
    expect(() => assertLifecycleSeriesPostponable(managed)).toThrow(/adiada/);
  });

  it("recorrência e cadência (identidade) não mudam", () => {
    expect(() =>
      assertLifecycleSeriesEditable(managed, { recurring: false }),
    ).toThrow();
    expect(() =>
      assertLifecycleSeriesEditable(managed, { recurrenceCadence: "YEARLY" }),
    ).toThrow();
    // Reenviar o mesmo valor não é mudança.
    expect(() =>
      assertLifecycleSeriesEditable(managed, {
        recurring: true,
        recurrenceCadence: "MONTHLY",
      }),
    ).not.toThrow();
  });

  it("valor e descrição da PENDING continuam editáveis", () => {
    expect(() =>
      assertLifecycleSeriesEditable(managed, {
        amount: 230,
        description: "Novo texto",
      }),
    ).not.toThrow();
  });

  it("o vencimento da PAGA é a âncora: não muda", () => {
    const paid = { ...managed, status: "PAID" };
    expect(() =>
      assertLifecycleSeriesEditable(paid, { dueDate: "2026-11-30" }),
    ).toThrow(/âncora/);
    expect(() =>
      assertLifecycleSeriesEditable(paid, { dueDate: "2026-11-23" }),
    ).not.toThrow();
    expect(() =>
      assertLifecycleSeriesEditable(managed, { dueDate: "2026-11-30" }),
    ).not.toThrow();
  });

  it("série genérica não é afetada", () => {
    expect(() =>
      assertLifecycleSeriesEditable(generic, {
        recurring: false,
        recurrenceCadence: "YEARLY",
        dueDate: "2027-01-01",
      }),
    ).not.toThrow();
  });
});
