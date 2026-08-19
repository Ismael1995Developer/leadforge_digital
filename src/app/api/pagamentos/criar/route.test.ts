import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/pagamentos", () => ({
  gateway: {
    createPayment: vi.fn(),
    getPayment: vi.fn(),
    cancelPayment: vi.fn(),
  },
  paymentsConfigured: vi.fn(),
  recordPayment: vi.fn(),
}));
vi.mock("@/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));
// Ambos os portões são irrelevantes pra este teste (nenhum payload usa
// `reference`) — mockados só pra não puxar @/lib/spaces/server -> @/auth ->
// next-auth, que quebra fora do runtime de requisição do Next.js (mesma
// causa raiz documentada nos testes de integração de contratos/propostas).
vi.mock("@/lib/cobranca/gate", () => ({
  checkPaymentReferenceGate: vi
    .fn()
    .mockResolvedValue({ allowed: true, reason: null, contractId: null }),
}));
vi.mock("@/lib/sitePackages/checkout", () => ({
  checkSitePackageCheckoutGate: vi.fn().mockResolvedValue({
    allowed: true,
    reason: null,
    amount: null,
    clientId: null,
    sitePackageId: null,
  }),
}));

import { gateway, paymentsConfigured, recordPayment } from "@/lib/pagamentos";
import { logCritical } from "@/lib/observability/logger";
import { POST } from "./route";

const createPaymentMock = gateway.createPayment as unknown as ReturnType<
  typeof vi.fn
>;
const paymentsConfiguredMock = paymentsConfigured as unknown as ReturnType<
  typeof vi.fn
>;
const recordPaymentMock = recordPayment as unknown as ReturnType<typeof vi.fn>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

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

  paymentsConfiguredMock.mockReturnValue(true);
  logCriticalMock.mockResolvedValue(undefined);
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
