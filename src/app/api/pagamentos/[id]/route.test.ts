import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/pagamentos", () => ({
  getPaymentById: vi.fn(),
  updatePaymentByExternalId: vi.fn(),
  gateway: { getPayment: vi.fn() },
}));
vi.mock("@backend/lib/cobranca", () => ({
  settleInvoiceFromApprovedPayment: vi.fn(),
}));
vi.mock("@backend/lib/sitePackages/checkout", () => ({
  settleSitePackagePurchaseFromApprovedPayment: vi.fn(),
}));

import {
  gateway,
  getPaymentById,
  updatePaymentByExternalId,
} from "@backend/lib/pagamentos";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca";
import { settleSitePackagePurchaseFromApprovedPayment } from "@backend/lib/sitePackages/checkout";
import { GET } from "./route";

const getLocalMock = getPaymentById as unknown as ReturnType<typeof vi.fn>;
const getProviderMock = gateway.getPayment as unknown as ReturnType<
  typeof vi.fn
>;
const updateMock = updatePaymentByExternalId as unknown as ReturnType<
  typeof vi.fn
>;
const settleInvoiceMock =
  settleInvoiceFromApprovedPayment as unknown as ReturnType<typeof vi.fn>;
const settlePackageMock =
  settleSitePackagePurchaseFromApprovedPayment as unknown as ReturnType<
    typeof vi.fn
  >;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  settleInvoiceMock.mockResolvedValue(true);
  settlePackageMock.mockResolvedValue(false);
});

describe("GET /api/pagamentos/[id] — reconsulta e baixa", () => {
  it("pagamento aprovado no polling usa a mesma baixa verificada do webhook", async () => {
    const local = {
      id: "pay-1",
      externalId: "ORD-1",
      status: "pending",
      statusDetail: null,
      amount: 100,
      tenantId: "leadforge",
      space: "marketing",
      provider: "mercadopago",
      currency: "BRL",
      reference: "invoice:inv-1",
      method: "pix",
      description: "Invoice 1",
      createdAt: new Date().toISOString(),
    };
    const fresh = {
      externalId: "ORD-1",
      status: "approved",
      amount: 100,
      paidAmount: 100,
      currency: "BRL",
      reference: "invoiceinv-1",
      method: "pix",
    };
    const updated = { ...local, status: "approved" };
    getLocalMock.mockResolvedValue(local);
    getProviderMock.mockResolvedValue(fresh);
    updateMock.mockResolvedValue(updated);

    const response = await GET(
      new NextRequest("http://localhost/api/pagamentos/pay-1"),
      { params: Promise.resolve({ id: "pay-1" }) },
    );

    expect(response.status).toBe(200);
    expect(settleInvoiceMock).toHaveBeenCalledWith(updated, fresh);
    expect(settlePackageMock).toHaveBeenCalledWith("invoice:inv-1", "pay-1");
  });

  it("pagamento ainda pendente não tenta liquidar Invoice", async () => {
    getLocalMock.mockResolvedValue({
      id: "pay-2",
      externalId: "ORD-2",
      status: "pending",
      amount: 100,
      method: "pix",
    });
    getProviderMock.mockResolvedValue({
      externalId: "ORD-2",
      status: "pending",
    });
    updateMock.mockResolvedValue({
      id: "pay-2",
      reference: "invoice:inv-2",
      status: "pending",
    });

    const response = await GET(
      new NextRequest("http://localhost/api/pagamentos/pay-2"),
      { params: Promise.resolve({ id: "pay-2" }) },
    );

    expect(response.status).toBe(200);
    expect(settleInvoiceMock).not.toHaveBeenCalled();
    expect(settlePackageMock).not.toHaveBeenCalled();
  });

  it("Payment já aprovado localmente reconsulta e tenta concluir Invoice ainda pendente", async () => {
    const local = {
      id: "pay-3",
      externalId: "ORD-3",
      status: "approved",
      amount: 100,
      reference: "invoice:inv-3",
      method: "pix",
    };
    const fresh = {
      externalId: "ORD-3",
      status: "approved",
      amount: 100,
      paidAmount: 100,
      currency: "BRL",
      reference: "invoiceinv-3",
      method: "pix",
    };
    const updated = { ...local, status: "approved" };
    getLocalMock.mockResolvedValue(local);
    getProviderMock.mockResolvedValue(fresh);
    updateMock.mockResolvedValue(updated);

    await GET(new NextRequest("http://localhost/api/pagamentos/pay-3"), {
      params: Promise.resolve({ id: "pay-3" }),
    });

    expect(settleInvoiceMock).toHaveBeenCalledWith(updated, fresh);
  });
});
