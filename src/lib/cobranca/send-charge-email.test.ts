/**
 * sendChargeEmail — TO = FINANCE ?? Client.email (Etapa 12), com fallback
 * legado quando Invoice.clientId é nulo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const sendEmail = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ success: true, messageId: "m1" }),
);
const resolveEmailDispatch = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    cc: ["cc.space@preview.invalid"],
    source: "recipients",
    senderProfile: "FINANCE",
  }),
);
const resolveClientPrimaryEmail = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    email: "cliente@acme.test",
    source: "CLIENT_DEFAULT",
    purpose: "FINANCE",
  }),
);
const renderBilling = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    source: "SYSTEM",
    templateSource: "SYSTEM",
    mode: "CODE_RENDERER",
    subject: "Cobrança — Mensalidade (R$\u00a01.234,56)",
    html: "<html>billing</html>",
  }),
);

vi.mock("@/lib/email/sender", () => ({ sendEmail }));
vi.mock("@/lib/email/resolve-dispatch", () => ({ resolveEmailDispatch }));
vi.mock("@/lib/email/functional-recipients", () => ({
  resolveClientPrimaryEmail,
}));
vi.mock("@/lib/email/templates/render-dispatch", () => ({
  renderBillingChargeIssuedForDispatch: renderBilling,
}));
vi.mock("@/lib/marca/repository", () => ({
  getSpaceLogo: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/marca/client-brand", () => ({
  getClientLogoForEmbedding: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/comercial/eventos", () => ({
  logCommercialEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./gate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./gate")>();
  return {
    ...actual,
    assertContractBillable: vi.fn().mockResolvedValue(undefined),
    assertInvoiceBillable: vi.fn().mockResolvedValue(undefined),
  };
});
vi.mock("@/lib/contratos/repository", () => ({
  activateServicesForPaidProposal: vi.fn(),
}));

const invoiceFindUnique = vi.hoisted(() => vi.fn());
const invoiceUpdate = vi.hoisted(() => vi.fn().mockResolvedValue({}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    invoice: {
      findUnique: invoiceFindUnique,
      update: invoiceUpdate,
    },
  },
}));

import { sendChargeEmail } from "./repository";
import { BadRequestError } from "@/lib/api";

const BASE_INV = {
  id: "inv-1",
  tenantId: "leadforge",
  space: "marketing",
  type: "RECEIVABLE",
  status: "PENDING",
  description: "Mensalidade",
  amount: 1234.56,
  dueDate: new Date("2026-10-15T00:00:00.000Z"),
  clientId: "client-a",
  contractId: "ctr-1",
  proposalId: null,
  shareToken: "tok-already",
  client: { companyName: "Acme", email: "cliente@acme.test" },
};

beforeEach(() => {
  sendEmail.mockClear();
  resolveEmailDispatch.mockClear();
  resolveClientPrimaryEmail.mockClear();
  renderBilling.mockClear();
  invoiceUpdate.mockClear();
  invoiceFindUnique.mockResolvedValue(BASE_INV);
  sendEmail.mockResolvedValue({ success: true, messageId: "m1" });
  resolveEmailDispatch.mockResolvedValue({
    cc: ["cc.space@preview.invalid"],
    source: "recipients",
    senderProfile: "FINANCE",
  });
  resolveClientPrimaryEmail.mockResolvedValue({
    email: "cliente@acme.test",
    source: "CLIENT_DEFAULT",
    purpose: "FINANCE",
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("sendChargeEmail — Etapa 12 (FINANCE ?? Client.email + legado)", () => {
  it("clientId + sem FINANCE → Client.email; From FINANCE; TO removível de CC", async () => {
    const result = await sendChargeEmail("inv-1");

    expect(resolveClientPrimaryEmail).toHaveBeenCalledWith({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
      purpose: "FINANCE",
    });
    expect(result.sentTo).toBe("cliente@acme.test");
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: "billing.charge_issued",
        to: "cliente@acme.test",
        clientId: "client-a",
      }),
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "cliente@acme.test",
        senderProfile: "FINANCE",
        cc: ["cc.space@preview.invalid"],
      }),
    );
  });

  it("clientId + FINANCE → TO funcional no dispatch (TO ∩ CC)", async () => {
    resolveClientPrimaryEmail.mockResolvedValue({
      email: "financeiro@acme.test",
      source: "FUNCTIONAL",
      purpose: "FINANCE",
    });
    await sendChargeEmail("inv-1");
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "financeiro@acme.test" }),
    );
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ to: "financeiro@acme.test" }),
    );
  });

  it("clientId + NONE → BadRequestError; nunca envia", async () => {
    resolveClientPrimaryEmail.mockResolvedValue({
      email: null,
      source: "NONE",
      purpose: "FINANCE",
    });
    await expect(sendChargeEmail("inv-1")).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sem clientId + TO legado válido → envia sem resolver functional", async () => {
    invoiceFindUnique.mockResolvedValue({
      ...BASE_INV,
      clientId: null,
      client: { companyName: null, email: "avulso@preview.invalid" },
    });
    const result = await sendChargeEmail("inv-1");
    expect(resolveClientPrimaryEmail).not.toHaveBeenCalled();
    expect(result.sentTo).toBe("avulso@preview.invalid");
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "avulso@preview.invalid",
        clientId: null,
      }),
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "avulso@preview.invalid" }),
    );
  });

  it("sem clientId e sem TO legado → BadRequestError seguro", async () => {
    invoiceFindUnique.mockResolvedValue({
      ...BASE_INV,
      clientId: null,
      client: { companyName: null, email: null },
    });
    await expect(sendChargeEmail("inv-1")).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(resolveClientPrimaryEmail).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("falha SMTP: chargeError, sem chargeSentAt", async () => {
    sendEmail.mockResolvedValue({
      success: false,
      error: "SMTP down",
    });
    await expect(sendChargeEmail("inv-1")).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(invoiceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { chargeError: "SMTP down" },
      }),
    );
    const successUpdates = invoiceUpdate.mock.calls.filter(
      (c) => c[0]?.data && "chargeSentAt" in c[0].data,
    );
    expect(successUpdates).toHaveLength(0);
  });
});
