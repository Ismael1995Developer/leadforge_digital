import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/pagamentos", () => ({
  gateway: {
    getPayment: vi.fn(),
    createPayment: vi.fn(),
    cancelPayment: vi.fn(),
  },
  paymentsConfigured: vi.fn(),
  updatePaymentByExternalId: vi.fn(),
  verifyMercadoPagoWebhook: vi.fn(),
  mpWebhookSecret: vi.fn(),
}));
vi.mock("@/lib/cobranca", () => ({
  settleInvoiceFromApprovedPayment: vi.fn(),
}));
vi.mock("@/lib/sitePackages/checkout", () => ({
  settleSitePackagePurchaseFromApprovedPayment: vi.fn(),
}));
vi.mock("@/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));

import {
  gateway,
  paymentsConfigured,
  updatePaymentByExternalId,
  verifyMercadoPagoWebhook,
} from "@/lib/pagamentos";
import { settleInvoiceFromApprovedPayment } from "@/lib/cobranca";
import { settleSitePackagePurchaseFromApprovedPayment } from "@/lib/sitePackages/checkout";
import { logCritical } from "@/lib/observability/logger";
import { POST } from "./route";

const getPaymentMock = gateway.getPayment as unknown as ReturnType<
  typeof vi.fn
>;
const paymentsConfiguredMock = paymentsConfigured as unknown as ReturnType<
  typeof vi.fn
>;
const updatePaymentMock = updatePaymentByExternalId as unknown as ReturnType<
  typeof vi.fn
>;
const verifyWebhookMock = verifyMercadoPagoWebhook as unknown as ReturnType<
  typeof vi.fn
>;
const settleInvoiceMock =
  settleInvoiceFromApprovedPayment as unknown as ReturnType<typeof vi.fn>;
const settleSitePackageMock =
  settleSitePackagePurchaseFromApprovedPayment as unknown as ReturnType<
    typeof vi.fn
  >;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

function req(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/pagamentos/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  getPaymentMock.mockReset();
  paymentsConfiguredMock.mockReset();
  updatePaymentMock.mockReset();
  verifyWebhookMock.mockReset();
  settleInvoiceMock.mockReset();
  settleSitePackageMock.mockReset();
  logCriticalMock.mockReset();

  paymentsConfiguredMock.mockReturnValue(true);
  verifyWebhookMock.mockReturnValue(true);
  settleInvoiceMock.mockResolvedValue(true);
  settleSitePackageMock.mockResolvedValue(false);
  logCriticalMock.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("POST /api/pagamentos/webhook — regra HTTP preservada", () => {
  it("gateway não configurado → 200, sem tocar no logger", async () => {
    paymentsConfiguredMock.mockReturnValue(false);
    const res = await POST(req({}));
    expect(res.status).toBe(200);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("assinatura inválida → 401 (erro esperado de negócio, não gera CRITICAL)", async () => {
    verifyWebhookMock.mockReturnValue(false);
    const res = await POST(req({ id: "123" }));
    expect(res.status).toBe(401);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("evento de tipo ignorado → 200, sem tocar no logger", async () => {
    const res = await POST(req({ type: "subscription_preapproval" }));
    expect(res.status).toBe(200);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("pagamento aprovado + settlement com sucesso → 200, nenhum CRITICAL", async () => {
    getPaymentMock.mockResolvedValue({
      externalId: "mp-123",
      status: "approved",
    });
    updatePaymentMock.mockResolvedValue({
      id: "pay-1",
      reference: "invoice:inv-1",
      status: "approved",
    });

    const res = await POST(req({ data: { id: "mp-123" } }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(settleInvoiceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "pay-1",
        reference: "invoice:inv-1",
      }),
      expect.objectContaining({ externalId: "mp-123", status: "approved" }),
    );
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("falha inesperada (settlement lança) → webhook AINDA responde 200 (regra preservada), exatamente 1 CRITICAL", async () => {
    getPaymentMock.mockResolvedValue({
      externalId: "mp-456",
      status: "approved",
    });
    updatePaymentMock.mockResolvedValue({
      id: "pay-2",
      reference: "invoice:inv-2",
      status: "approved",
    });
    settleInvoiceMock.mockRejectedValue(
      new Error("falha inesperada no settlement"),
    );

    const res = await POST(req({ data: { id: "mp-456" } }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(logCriticalMock).toHaveBeenCalledTimes(1);
  });

  it("falha do próprio logger (logCritical rejeita) não altera a resposta do webhook", async () => {
    getPaymentMock.mockRejectedValue(new Error("Mercado Pago fora do ar"));
    logCriticalMock.mockRejectedValue(new Error("banco de log indisponível"));

    const res = await POST(req({ data: { id: "mp-789" } }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("POST /api/pagamentos/webhook — contexto financeiro no log CRITICAL", () => {
  it("inclui paymentId externo, invoiceId, status e dataId quando disponíveis", async () => {
    getPaymentMock.mockResolvedValue({
      externalId: "mp-999",
      status: "approved",
    });
    updatePaymentMock.mockResolvedValue({
      id: "pay-3",
      reference: "invoice:inv-999",
      status: "approved",
    });
    settleInvoiceMock.mockRejectedValue(new Error("falha simulada"));

    await POST(req({ data: { id: "mp-999" } }));

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const input = logCriticalMock.mock.calls[0][0];
    expect(input.scope).toBe("pagamentos");
    expect(input.action).toBe("mercadopago-webhook");
    expect(input.metadata).toMatchObject({
      paymentIdExterno: "mp-999",
      invoiceId: "inv-999",
      statusPagamento: "approved",
      dataId: "mp-999",
    });
  });

  it("falha ANTES de resolver o pagamento (ex.: getPayment lança) ainda loga com o contexto parcial disponível (dataId)", async () => {
    getPaymentMock.mockRejectedValue(new Error("timeout ao consultar o MP"));

    await POST(req({ data: { id: "mp-early-fail" } }));

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const input = logCriticalMock.mock.calls[0][0];
    expect(input.metadata.dataId).toBe("mp-early-fail");
    expect(input.metadata.paymentIdExterno).toBeUndefined();
  });

  it("nunca envia secret/payload bruto/token/CPF ao logger — só os campos permitidos", async () => {
    getPaymentMock.mockResolvedValue({
      externalId: "mp-secure",
      status: "approved",
    });
    updatePaymentMock.mockResolvedValue({
      id: "pay-4",
      reference: "invoice:inv-secure",
      status: "approved",
    });
    settleInvoiceMock.mockRejectedValue(new Error("falha simulada"));

    await POST(
      req(
        {
          data: { id: "mp-secure" },
          // Campos que NUNCA deveriam chegar ao logger — não estão em
          // nenhum lugar do código que constrói o log, mas o teste prova
          // isso concretamente inspecionando a chamada inteira.
          card: { number: "4111111111111111", cvv: "123" },
          payer: { email: "cliente@example.com", cpf: "12345678901" },
        },
        { authorization: "Bearer super-secret-token", cookie: "session=xyz" },
      ),
    );

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logCriticalMock.mock.calls[0][0]);
    expect(serialized).not.toContain("4111111111111111");
    expect(serialized).not.toContain("cliente@example.com");
    expect(serialized).not.toContain("12345678901");
    expect(serialized).not.toContain("super-secret-token");
    expect(serialized).not.toContain("session=xyz");
    expect(serialized).not.toContain("authorization");
    expect(serialized).not.toContain("cookie");
  });
});
