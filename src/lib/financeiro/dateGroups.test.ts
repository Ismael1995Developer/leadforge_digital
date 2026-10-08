import { describe, expect, it } from "vitest";
import { groupByMonth } from "./dateGroups";
import type { InvoiceDTO } from "./types";

const lancamento = (over: Partial<InvoiceDTO>) =>
  ({
    type: "PAYABLE",
    status: "PENDING",
    amount: 0,
    dueDate: "2026-01-05T00:00:00.000Z",
    ...over,
  }) as InvoiceDTO;

describe("groupByMonth", () => {
  it("cancelado fica na lista do mês, mas não soma no subtotal", () => {
    const [janeiro] = groupByMonth([
      lancamento({ amount: 100 }),
      lancamento({ amount: 4000, status: "CANCELLED" }),
      lancamento({ amount: 50, type: "RECEIVABLE", status: "PAID" }),
    ]);
    expect(janeiro.items).toHaveLength(3);
    expect(janeiro.totalPayable).toBe(100);
    expect(janeiro.totalReceivable).toBe(50);
  });
});
