import { describe, expect, it } from "vitest";
import {
  createInvoiceSchema,
  payInvoiceSchema,
  updateInvoiceSchema,
} from "./validation";

describe("updateInvoiceSchema — cancelamento (contrato da Karine)", () => {
  it("canceled: true com motivo vira status CANCELLED", () => {
    const r = updateInvoiceSchema.parse({
      canceled: true,
      cancelReason: "Empresa não vai pagar",
    });
    expect(r).toEqual({
      status: "CANCELLED",
      cancelReason: "Empresa não vai pagar",
    });
  });

  it("cancel: true é aceito como sinônimo", () => {
    const r = updateInvoiceSchema.parse({ cancel: true, cancelReason: "x" });
    expect(r.status).toBe("CANCELLED");
    expect(r).not.toHaveProperty("cancel");
  });

  it("cancelar sem motivo é recusado — pelas três formas", () => {
    for (const body of [
      { canceled: true },
      { cancel: true, cancelReason: "   " },
      { status: "CANCELLED" },
    ]) {
      const r = updateInvoiceSchema.safeParse(body);
      expect(r.success).toBe(false);
      expect(r.error?.issues[0].path).toEqual(["cancelReason"]);
    }
  });

  it("cancelar e mudar o status na mesma operação é recusado", () => {
    const r = updateInvoiceSchema.safeParse({
      canceled: true,
      cancelReason: "x",
      status: "PAID",
    });
    expect(r.success).toBe(false);
  });

  it("canceled: false é ignorado (cancelado não reabre)", () => {
    expect(updateInvoiceSchema.parse({ canceled: false })).toEqual({});
  });
});

describe("pagamento nos schemas", () => {
  it("valor pago aceita texto pt-BR e forma de pagamento da lista", () => {
    const r = updateInvoiceSchema.parse({
      paidAmount: "1.092,27",
      paymentMethod: "pix",
    });
    expect(r.paidAmount).toBe(1092.27);
    expect(r.paymentMethod).toBe("pix");
  });

  it("forma de pagamento fora da lista é recusada", () => {
    expect(
      updateInvoiceSchema.safeParse({ paymentMethod: "bitcoin" }).success,
    ).toBe(false);
  });

  it("data de pagamento futura é recusada", () => {
    expect(payInvoiceSchema.safeParse({ paidAt: "2999-01-01" }).success).toBe(
      false,
    );
  });

  it("corpo vazio do Pago continua válido (quita o saldo hoje)", () => {
    expect(payInvoiceSchema.parse({})).toEqual({});
  });

  it("criar já pago com valor menor que o total é recusado", () => {
    const r = createInvoiceSchema.safeParse({
      description: "valor Kelly",
      amount: "1.092,27",
      dueDate: "2026-10-08",
      status: "PAID",
      paidAt: "2026-10-08",
      paidAmount: "500,00",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["paidAmount"]);
  });

  it("lançamento novo não nasce cancelado", () => {
    const r = createInvoiceSchema.safeParse({
      description: "Teste",
      amount: 10,
      dueDate: "2026-10-08",
      status: "CANCELLED",
    });
    expect(r.success).toBe(false);
  });
});
