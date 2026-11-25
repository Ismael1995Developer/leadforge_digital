import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  formatReceiptNumber,
  receiptStatusOf,
  renderReceiptPdf,
  splitChargeLines,
  type ReceiptSnapshot,
} from "./receipt";

const snapshot: ReceiptSnapshot = {
  version: 1,
  issuer: {
    name: "LeadForge Digital",
    document: "00.000.000/0001-00",
    address: "Porto Alegre - RS",
    email: "contato@exemplo.test",
    phone: "",
  },
  payer: {
    organizationName: "Escritório <b>Teste</b> & Cia",
    holderName: "Ana",
  },
  product: { key: "erp_juridico", name: "LegisPro" },
  plan: { code: "premium", label: "Premium", cycle: "mensal" },
  amounts: {
    grossCents: 38900,
    discountCents: 3890,
    creditCents: 1000,
    paidCents: 34010,
    currency: "BRL",
  },
  lines: [
    { description: "Premium — mensal", amountCents: 38900 },
    { description: "Cupom", amountCents: -3890 },
    { description: "Crédito", amountCents: -1000 },
  ],
  paidAt: "2032-03-10T15:00:00.000Z",
  period: {
    start: "2032-03-10T15:00:00.000Z",
    end: "2032-04-10T15:00:00.000Z",
  },
  transaction: { reference: "123456789", method: "Cartão de crédito" },
};

describe("número do recibo", () => {
  it("REC-AAAA-NNNNNN com 6 dígitos", () => {
    expect(formatReceiptNumber(2026, 1)).toBe("REC-2026-000001");
    expect(formatReceiptNumber(2026, 123456)).toBe("REC-2026-123456");
  });
});

describe("splitChargeLines", () => {
  it("separa bruto, desconto e crédito pelas linhas da cobrança", () => {
    expect(
      splitChargeLines([
        { code: "package.premium", description: "x", amountCents: 38900 },
        { code: "discount.abc", description: "c", amountCents: -3890 },
        { code: "credit.xyz", description: "k", amountCents: -1000 },
      ]),
    ).toEqual({ grossCents: 38900, discountCents: 3890, creditCents: 1000 });
  });
});

describe("receiptStatusOf — estorno derivado, nunca gravado", () => {
  const base = { amountCents: 10000 };
  it("pago", () => {
    expect(
      receiptStatusOf({ ...base, chargeStatus: "paid", refundedCents: 0 }),
    ).toEqual({ kind: "paid" });
  });
  it("estorno total, pela cobrança ou pela soma confirmada", () => {
    expect(
      receiptStatusOf({ ...base, chargeStatus: "refunded", refundedCents: 0 }),
    ).toMatchObject({ kind: "refunded", refundedCents: 10000 });
    expect(
      receiptStatusOf({ ...base, chargeStatus: "paid", refundedCents: 10000 }),
    ).toMatchObject({ kind: "refunded" });
  });
  it("estorno parcial mantém a cobrança paga mas marca o recibo", () => {
    expect(
      receiptStatusOf({ ...base, chargeStatus: "paid", refundedCents: 2500 }),
    ).toEqual({ kind: "partially_refunded", refundedCents: 2500 });
  });
  it("chargeback", () => {
    expect(
      receiptStatusOf({
        ...base,
        chargeStatus: "charged_back",
        refundedCents: 0,
      }),
    ).toEqual({ kind: "charged_back" });
  });
});

describe("renderReceiptPdf", () => {
  it.each([
    { kind: "paid" as const },
    { kind: "partially_refunded" as const, refundedCents: 2500 },
    { kind: "refunded" as const, refundedCents: 34010 },
    { kind: "charged_back" as const },
  ])("gera um PDF válido para o estado $kind", async (status) => {
    const bytes = await renderReceiptPdf({
      number: "REC-2032-000001",
      issuedAt: new Date("2032-03-10T15:05:00.000Z"),
      snapshot,
      status,
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getTitle()).toBe("Recibo REC-2032-000001");
  });

  it("não quebra com texto de usuário hostil nem emoji (sanitização do escritor)", async () => {
    const hostile: ReceiptSnapshot = {
      ...snapshot,
      payer: {
        organizationName: "Org \u0000‮ 😀 <script>alert(1)</script>",
        holderName: "Zé \n da Silva",
      },
    };
    const bytes = await renderReceiptPdf({
      number: "REC-2032-000002",
      issuedAt: new Date("2032-03-10T15:05:00.000Z"),
      snapshot: hostile,
      status: { kind: "paid" },
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });
});
