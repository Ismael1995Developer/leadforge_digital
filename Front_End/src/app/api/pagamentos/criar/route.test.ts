import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/pagamentos", () => ({
  gateway: {
    createPayment: vi.fn(),
    getPayment: vi.fn(),
    cancelPayment: vi.fn(),
  },
  paymentsConfigured: vi.fn(),
  recordPayment: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));
// Ambos os portões são irrelevantes pra este teste (nenhum payload usa
// `reference`) — mockados só pra não puxar @backend/lib/spaces/server -> @/auth ->
// next-auth, que quebra fora do runtime de requisição do Next.js (mesma
// causa raiz documentada nos testes de integração de contratos/propostas).
vi.mock("@backend/lib/cobranca/gate", () => ({
  resolveInvoiceCheckout: vi.fn().mockResolvedValue({
    recognized: false,
    allowed: true,
    reason: null,
    invoice: null,
  }),
  // null = fatura sem restrição de método (sem proposta).
  resolveInvoiceAllowedMethods: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/sitePackages/checkout", () => ({
  checkSitePackageCheckoutGate: vi.fn().mockResolvedValue({
    allowed: true,
    reason: null,
    amount: null,
    clientId: null,
    sitePackageId: null,
    tenantId: null,
    space: null,
  }),
}));

import {
  gateway,
  paymentsConfigured,
  recordPayment,
} from "@backend/lib/pagamentos";
import {
  resolveInvoiceAllowedMethods,
  resolveInvoiceCheckout,
} from "@backend/lib/cobranca/gate";
import { checkSitePackageCheckoutGate } from "@backend/lib/sitePackages/checkout";
import { logCritical } from "@backend/lib/observability/logger";
import { POST } from "./route";

const createPaymentMock = gateway.createPayment as unknown as ReturnType<
  typeof vi.fn
>;
const paymentsConfiguredMock = paymentsConfigured as unknown as ReturnType<
  typeof vi.fn
>;
const recordPaymentMock = recordPayment as unknown as ReturnType<typeof vi.fn>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;
const resolveInvoiceCheckoutMock =
  resolveInvoiceCheckout as unknown as ReturnType<typeof vi.fn>;
const allowedMethodsMock =
  resolveInvoiceAllowedMethods as unknown as ReturnType<typeof vi.fn>;
const sitePackageGateMock =
  checkSitePackageCheckoutGate as unknown as ReturnType<typeof vi.fn>;

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    amount: 100,
    description: "Pagamento de teste",
    paymentMethodId: "pix",
    paymentType: "bank_transfer",
    payerEmail: "cliente@example.com",
    ...overrides,
  };
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/pagamentos/criar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  createPaymentMock.mockReset();
  paymentsConfiguredMock.mockReset();
  recordPaymentMock.mockReset();
  logCriticalMock.mockReset();
  resolveInvoiceCheckoutMock.mockReset();
  sitePackageGateMock.mockReset();
  allowedMethodsMock.mockReset();
  allowedMethodsMock.mockResolvedValue(null);

  paymentsConfiguredMock.mockReturnValue(true);
  logCriticalMock.mockResolvedValue(undefined);
  resolveInvoiceCheckoutMock.mockResolvedValue({
    recognized: false,
    allowed: true,
    reason: null,
    invoice: null,
  });
  sitePackageGateMock.mockResolvedValue({
    allowed: true,
    reason: null,
    amount: null,
    clientId: null,
    sitePackageId: null,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/pagamentos/criar — createPayment → recordPayment", () => {
  it("sucesso completo (gateway + persistência) → 200, nenhum CRITICAL", async () => {
    createPaymentMock.mockResolvedValue({
      externalId: "mp-ok-1",
      status: "approved",
    });
    recordPaymentMock.mockResolvedValue({ id: "payment-local-1" });

    const res = await POST(req(validBody()));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.externalId).toBe("mp-ok-1");
    expect(createPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 100,
        description: "Pagamento de teste",
      }),
    );
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("gateway cria o pagamento, mas a persistência local falha → 1 CRITICAL, propaga pelo fluxo existente (500)", async () => {
    createPaymentMock.mockResolvedValue({
      externalId: "mp-created-2",
      status: "approved",
    });
    recordPaymentMock.mockRejectedValue(
      new Error("falha simulada ao gravar Payment local"),
    );

    const res = await POST(req(validBody()));

    // Regra preservada: mesmo status/comportamento de hoje (500 genérico via
    // handleApiError) — só o log CRITICAL é novo.
    expect(res.status).toBe(500);
    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const input = logCriticalMock.mock.calls[0][0];
    expect(input.scope).toBe("pagamentos");
    expect(input.action).toBe("gateway-payment");
    expect(input.metadata).toMatchObject({
      externalPaymentId: "mp-created-2",
      statusGateway: "approved",
    });
  });

  it("falha do próprio logger (logCritical rejeita) não altera a resposta original", async () => {
    createPaymentMock.mockResolvedValue({
      externalId: "mp-created-3",
      status: "approved",
    });
    recordPaymentMock.mockRejectedValue(new Error("falha simulada"));
    logCriticalMock.mockRejectedValue(new Error("logger indisponível"));

    const res = await POST(req(validBody()));

    expect(res.status).toBe(500);
  });

  it("falha do gateway (createPayment) → comportamento inalterado, nenhum CRITICAL novo (fora do escopo desta correção)", async () => {
    createPaymentMock.mockRejectedValue({
      errors: [{ code: "invalid_users_involved", message: "Erro simulado" }],
    });

    const res = await POST(req(validBody()));

    expect(res.status).toBe(422);
    expect(recordPaymentMock).not.toHaveBeenCalled();
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("nunca envia CPF/e-mail/token/payload bruto ao logger — só os campos permitidos", async () => {
    createPaymentMock.mockResolvedValue({
      externalId: "mp-secure",
      status: "approved",
      raw: { some: "raw-provider-body" },
    });
    recordPaymentMock.mockRejectedValue(new Error("falha simulada"));

    await POST(
      req(
        validBody({
          payerEmail: "sensivel@example.com",
          payerDocNumber: "12345678901",
          token: "card-token-secreto",
        }),
      ),
    );

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logCriticalMock.mock.calls[0][0]);
    expect(serialized).not.toContain("sensivel@example.com");
    expect(serialized).not.toContain("12345678901");
    expect(serialized).not.toContain("card-token-secreto");
    expect(serialized).not.toContain("raw-provider-body");
  });
});

describe("POST /api/pagamentos/criar — autoridade financeira do servidor", () => {
  const attemptId = "9ec8f38a-8570-4ab0-b49a-ecce3de61337";

  function invoiceCheckout() {
    resolveInvoiceCheckoutMock.mockResolvedValue({
      recognized: true,
      allowed: true,
      reason: null,
      invoice: {
        id: "inv-100",
        tenantId: "leadforge",
        space: "myfamily",
        amount: 100,
        description: "Invoice canônica",
        currency: "BRL",
      },
    });
    createPaymentMock.mockResolvedValue({
      externalId: "mp-invoice-100",
      status: "pending",
    });
    recordPaymentMock.mockResolvedValue({ id: "payment-invoice-100" });
  }

  it("Invoice R$100 + client envia R$1 → cobra e grava somente R$100 canônico", async () => {
    invoiceCheckout();

    const res = await POST(
      req(
        validBody({
          amount: 1,
          description: "descrição manipulada",
          reference: "invoice:inv-100",
          chargeToken: "token-publico-valido",
          attemptId,
          space: "marketing",
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(createPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 100,
        description: "Invoice canônica",
        tenantId: "leadforge",
        space: "myfamily",
        currency: "BRL",
        reference: "invoice:inv-100",
        idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(recordPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 100, space: "myfamily" }),
      expect.anything(),
    );
    const sent = createPaymentMock.mock.calls[0][0];
    expect(sent).not.toHaveProperty("chargeToken");
  });

  it("método fora do permitido pela proposta → 400 e não chega ao gateway (Pix com desconto só quita no Pix)", async () => {
    invoiceCheckout();
    allowedMethodsMock.mockResolvedValue(["pix"]);

    const res = await POST(
      req(
        validBody({
          paymentMethodId: "visa",
          paymentType: "credit_card",
          token: "card-token",
          reference: "invoice:inv-100",
          chargeToken: "token-publico-valido",
          attemptId,
        }),
      ),
    );

    expect(res.status).toBe(400);
    expect(createPaymentMock).not.toHaveBeenCalled();
  });

  it("método permitido pela proposta segue; valor continua o da Invoice", async () => {
    invoiceCheckout();
    allowedMethodsMock.mockResolvedValue(["pix"]);

    const res = await POST(
      req(
        validBody({
          amount: 1,
          paymentType: "bank_transfer",
          reference: "invoice:inv-100",
          chargeToken: "token-publico-valido",
          attemptId,
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(createPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 100 }),
    );
  });

  it("retry da mesma tentativa de Invoice reutiliza a mesma chave MP", async () => {
    invoiceCheckout();

    const body = validBody({
      reference: "invoice:inv-100",
      chargeToken: "token-publico-valido",
      attemptId,
    });
    await POST(req(body));
    await POST(req(body));

    expect(createPaymentMock).toHaveBeenCalledTimes(2);
    expect(createPaymentMock.mock.calls[0][0].idempotencyKey).toBe(
      createPaymentMock.mock.calls[1][0].idempotencyKey,
    );
  });

  it("referência/token inválido ou Invoice já paga não chega ao gateway", async () => {
    resolveInvoiceCheckoutMock.mockResolvedValue({
      recognized: true,
      allowed: false,
      reason: "Esta cobrança já foi paga.",
      invoice: null,
    });

    const res = await POST(
      req(
        validBody({
          reference: "invoice:invalida",
          chargeToken: "token-invalido",
          attemptId,
        }),
      ),
    );

    expect(res.status).toBe(409);
    expect(createPaymentMock).not.toHaveBeenCalled();
    expect(recordPaymentMock).not.toHaveBeenCalled();
  });

  it("SitePackage: valor, escopo e idempotência são do servidor", async () => {
    sitePackageGateMock.mockResolvedValue({
      allowed: true,
      reason: null,
      amount: 450,
      clientId: "client-1",
      sitePackageId: "pkg-1",
      tenantId: "leadforge",
      space: "marketing",
    });
    createPaymentMock.mockResolvedValue({
      externalId: "mp-site-package",
      status: "pending",
    });
    recordPaymentMock.mockResolvedValue({ id: "payment-site-package" });

    const attemptId = "6f1c1c1e-1d6c-4d4e-9a52-0c2f3c8f6a11";
    const res = await POST(
      req(
        validBody({
          amount: 1,
          space: "solar",
          reference: "sitepkgcheckout:client-1:pkg-1",
          attemptId,
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(createPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 450,
        tenantId: "leadforge",
        space: "marketing",
        currency: "BRL",
        idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    const first = createPaymentMock.mock.calls.at(-1)![0].idempotencyKey;

    await POST(
      req(
        validBody({
          reference: "sitepkgcheckout:client-1:pkg-1",
          attemptId,
        }),
      ),
    );
    expect(createPaymentMock.mock.calls.at(-1)![0].idempotencyKey).toBe(first);
  });

  it("SitePackage sem attemptId é recusado antes do gateway", async () => {
    sitePackageGateMock.mockResolvedValue({
      allowed: true,
      reason: null,
      amount: 450,
      clientId: "client-1",
      sitePackageId: "pkg-1",
      tenantId: "leadforge",
      space: "marketing",
    });
    createPaymentMock.mockClear();
    const res = await POST(
      req(validBody({ reference: "sitepkgcheckout:client-1:pkg-1" })),
    );
    expect(res.status).toBe(400);
    expect(createPaymentMock).not.toHaveBeenCalled();
  });
});
