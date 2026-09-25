/**
 * sendChargeEmail — TO = Client.email, FINANCE, SAFE_CC, um sendEmail,
 * falha SMTP preserva chargeError (Etapa 10).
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
  renderBilling.mockClear();
  invoiceUpdate.mockClear();
  invoiceFindUnique.mockResolvedValue(BASE_INV);
  sendEmail.mockResolvedValue({ success: true, messageId: "m1" });
  resolveEmailDispatch.mockResolvedValue({
    cc: ["cc.space@preview.invalid"],
    source: "recipients",
    senderProfile: "FINANCE",
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("sendChargeEmail — Etapa 10", () => {
  it("TO = Client.email; From FINANCE; CC; um único sendEmail", async () => {
    const result = await sendChargeEmail("inv-1");

    expect(result.sentTo).toBe("cliente@acme.test");
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: "billing.charge_issued",
        to: "cliente@acme.test",
        clientId: "client-a",
      }),
    );
    expect(renderBilling).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "cliente@acme.test",
        senderProfile: "FINANCE",
        cc: ["cc.space@preview.invalid"],
        subject: expect.any(String),
        html: expect.any(String),
      }),
    );
    // Reply-To legado: não passa replyTo → sender usa EMAIL_FROM.
    expect(sendEmail.mock.calls[0]![0]).not.toHaveProperty("replyTo");
  });

  it("mudança de Client.email: próximo envio usa o novo TO", async () => {
    invoiceFindUnique.mockResolvedValue({
      ...BASE_INV,
      client: { companyName: "Acme", email: "novo@acme.test" },
    });
    await sendChargeEmail("inv-1");
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "novo@acme.test" }),
    );
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ to: "novo@acme.test" }),
    );
  });

  it("clientId nulo: dispatch sem client scoped; TO ainda exige e-mail", async () => {
    invoiceFindUnique.mockResolvedValue({
      ...BASE_INV,
      clientId: null,
      client: { companyName: null, email: "avulso@preview.invalid" },
    });
    await sendChargeEmail("inv-1");
    expect(resolveEmailDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: null,
        to: "avulso@preview.invalid",
      }),
    );
  });

  it("falha SMTP: chargeError, sem chargeSentAt, BadRequestError", async () => {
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
