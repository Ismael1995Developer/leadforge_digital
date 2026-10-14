import { describe, expect, it } from "vitest";
import {
  assertLifecycleSeriesEditable,
  assertLifecycleSeriesPostponable,
  assertLifecycleSeriesRemovable,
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
const paidSeries = { ...managed, status: "PAID" };
const cancelledSeries = { ...managed, status: "CANCELLED" };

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

  it("o vencimento não muda — nem o da paga (âncora) nem o da PENDING (sequência)", () => {
    const paid = { ...managed, status: "PAID" };
    expect(() =>
      assertLifecycleSeriesEditable(paid, { dueDate: "2026-11-30" }),
    ).toThrow(/âncora/);
    expect(() =>
      assertLifecycleSeriesEditable(managed, { dueDate: "2026-11-30" }),
    ).toThrow(/sequência de datas/);
    // Reenviar a mesma data não é mudança.
    expect(() =>
      assertLifecycleSeriesEditable(paid, { dueDate: "2026-11-23" }),
    ).not.toThrow();
    expect(() =>
      assertLifecycleSeriesEditable(managed, { dueDate: "2026-11-23" }),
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

describe("série do ciclo de vida — exclusão", () => {
  it("qualquer fatura da série é bloqueada; cancelar é o caminho", () => {
    expect(() => assertLifecycleSeriesRemovable(managed)).toThrow(/excluída/);
    expect(() => assertLifecycleSeriesRemovable(paidSeries)).toThrow();
    expect(() => assertLifecycleSeriesRemovable(cancelledSeries)).toThrow();
  });

  it("fatura fora da série continua excluível", () => {
    expect(() => assertLifecycleSeriesRemovable(generic)).not.toThrow();
  });
});
