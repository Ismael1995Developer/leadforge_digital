import { describe, expect, it } from "vitest";
import {
  assertBillingRunInvoiceEditable,
  assertBillingRunInvoiceRemovable,
  billingRunInvoiceViolations,
  type BillingRunInvoiceFacts,
} from "./billing-run-invoice";

const fromRun: BillingRunInvoiceFacts = {
  billingRunId: "run-1",
  amount: 1234.56,
  type: "RECEIVABLE",
  clientId: "c1",
  recurring: false,
  recurrenceCadence: null,
  status: "PENDING",
};

const common: BillingRunInvoiceFacts = { ...fromRun, billingRunId: null };

describe("fatura de fechamento por horas", () => {
  it("formulário reenviando os mesmos valores (com descrição nova) passa", () => {
    expect(
      billingRunInvoiceViolations(fromRun, {
        type: "RECEIVABLE",
        amount: 1234.56,
        clientId: "c1",
        recurring: false,
        status: "PENDING",
        description: "Horas de setembro — ajuste de texto",
        dueDate: "2026-10-20",
        notes: "ok",
      }),
    ).toEqual([]);
  });

  it("valor diferente do total congelado é recusado — inclusive 1 centavo", () => {
    expect(billingRunInvoiceViolations(fromRun, { amount: 1234.57 })).toEqual([
      "amount",
    ]);
    expect(() =>
      assertBillingRunInvoiceEditable(fromRun, { amount: 1000 }),
    ).toThrow(/Estornar/);
  });

  it("tipo, cliente e recorrência travados", () => {
    expect(
      billingRunInvoiceViolations(fromRun, {
        type: "PAYABLE",
        clientId: "outro",
        recurring: true,
        recurrenceCadence: "MONTHLY",
      }),
    ).toEqual(["type", "clientId", "recurring", "recurrenceCadence"]);
  });

  it("cancelar ou descancelar só pelo estorno; baixa PENDING ↔ PAID segue livre", () => {
    expect(
      billingRunInvoiceViolations(fromRun, { status: "CANCELLED" }),
    ).toEqual(["status"]);
    expect(
      billingRunInvoiceViolations(
        { ...fromRun, status: "CANCELLED" },
        { status: "PENDING" },
      ),
    ).toEqual(["status"]);
    expect(billingRunInvoiceViolations(fromRun, { status: "PAID" })).toEqual(
      [],
    );
  });

  it("exclusão recusada", () => {
    expect(() => assertBillingRunInvoiceRemovable(fromRun)).toThrow(
      /não pode ser excluída/,
    );
  });

  it("fatura comum mantém o comportamento anterior", () => {
    expect(
      billingRunInvoiceViolations(common, {
        amount: 1,
        type: "PAYABLE",
        status: "CANCELLED",
        recurring: true,
      }),
    ).toEqual([]);
    expect(() => assertBillingRunInvoiceRemovable(common)).not.toThrow();
  });
});
