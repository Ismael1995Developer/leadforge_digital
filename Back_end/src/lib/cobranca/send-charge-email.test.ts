/**
 * sendChargeEmail — TO = FINANCE ?? Client.email (Etapa 12), com fallback
 * legado quando Invoice.clientId é nulo. Gate comercial via sendAutomaticEmail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const sendAutomaticEmail = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    kind: "SENT",
    result: { success: true, messageId: "m1" },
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

vi.mock("@backend/lib/email/automatic-delivery", () => ({
  sendAutomaticEmail,
}));
vi.mock("@backend/lib/email/functional-recipients", () => ({
  resolveClientPrimaryEmail,
}));
vi.mock("@backend/lib/email/templates/render-dispatch", () => ({
  renderBillingChargeIssuedForDispatch: renderBilling,
}));
vi.mock("@backend/lib/marca/repository", () => ({
  getSpaceLogo: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/marca/client-brand", () => ({
  getClientLogoForEmbedding: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/comercial/eventos", () => ({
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
vi.mock("@backend/lib/contratos/repository", () => ({
  activateServicesForPaidProposal: vi.fn(),
}));

const invoiceFindUnique = vi.hoisted(() => vi.fn());
const invoiceUpdate = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const queueFindUnique = vi.hoisted(() => vi.fn().mockResolvedValue(null));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    invoice: {
      findUnique: invoiceFindUnique,
      update: invoiceUpdate,
    },
    emailDeliveryQueue: {
      findUnique: queueFindUnique,
    },
  },
}));

import { sendChargeEmail } from "./repository";
import { BadRequestError } from "@backend/lib/api";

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
  chargeSentAt: null,
  client: { companyName: "Acme", email: "cliente@acme.test" },
};

beforeEach(() => {
  sendAutomaticEmail.mockClear();
  resolveClientPrimaryEmail.mockClear();
  renderBilling.mockClear();
  invoiceUpdate.mockClear();
  queueFindUnique.mockReset();
  queueFindUnique.mockResolvedValue(null);
  invoiceFindUnique.mockResolvedValue(BASE_INV);
  sendAutomaticEmail.mockResolvedValue({
    kind: "SENT",
    result: { success: true, messageId: "m1" },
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
  it("clientId + sem FINANCE → Client.email via sendAutomaticEmail", async () => {
    const result = await sendChargeEmail("inv-1");

    expect(resolveClientPrimaryEmail).toHaveBeenCalledWith({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
      purpose: "FINANCE",
    });
    expect(result.sentTo).toBe("cliente@acme.test");
    expect(sendAutomaticEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: "billing.charge_issued",
        to: "cliente@acme.test",
        clientId: "client-a",
        revalidateInvoiceId: "inv-1",
      }),
    );
  });

  it("clientId + FINANCE → TO funcional", async () => {
    resolveClientPrimaryEmail.mockResolvedValue({
      email: "financeiro@acme.test",
      source: "FUNCTIONAL",
      purpose: "FINANCE",
    });
    await sendChargeEmail("inv-1");
    expect(sendAutomaticEmail).toHaveBeenCalledWith(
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
    expect(sendAutomaticEmail).not.toHaveBeenCalled();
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
    expect(sendAutomaticEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "avulso@preview.invalid",
        clientId: null,
      }),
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
    expect(sendAutomaticEmail).not.toHaveBeenCalled();
  });

  it("falha SMTP: chargeError, sem chargeSentAt", async () => {
    sendAutomaticEmail.mockResolvedValue({
      kind: "FAILED",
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

  it("fora do horário → QUEUED sem chargeSentAt (operação ok)", async () => {
    sendAutomaticEmail.mockResolvedValue({
      kind: "QUEUED",
      queueId: "q1",
      scheduledFor: "2026-09-28T11:00:00.000Z",
    });
    const result = await sendChargeEmail("inv-1");
    expect(result.sentTo).toBe("cliente@acme.test");
    const successUpdates = invoiceUpdate.mock.calls.filter(
      (c) => c[0]?.data && "chargeSentAt" in c[0].data,
    );
    expect(successUpdates).toHaveLength(0);
  });
});
