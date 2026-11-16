/**
 * Bug-030 — `POST /api/pagamentos/webhook` (rota da agência) com SaaS e agência
 * dividindo a aplicação do Mercado Pago. O controller é chamado direto; o
 * repasse ao SaaS, o gateway da agência e o logger são dublês.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getPayment = vi.fn();
const applyGatewayResult = vi.fn();
const forward = vi.fn();
const logCritical = vi.fn();
const logWarn = vi.fn();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({ prisma: {} }));
vi.mock("@backend/lib/pagamentos", () => ({
  gateway: { getPayment: (...a: unknown[]) => getPayment(...a) },
  getPaymentById: vi.fn(),
  paymentsConfigured: () => true,
  recordPayment: vi.fn(),
  updatePaymentByExternalId: vi.fn(),
  verifyMercadoPagoWebhook: () => true,
  mpWebhookSecret: () => "segredo-de-teste",
}));
vi.mock("@backend/lib/pagamentos/reconciliacao", () => ({
  applyGatewayResult: (...a: unknown[]) => applyGatewayResult(...a),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logCritical: (...a: unknown[]) => logCritical(...a),
  logWarn: (...a: unknown[]) => logWarn(...a),
}));
vi.mock("@backend/lib/saas-billing/provider/registry", () => ({
  getSaasBillingProvider: () => ({ key: "mercadopago" }),
}));
vi.mock("@backend/lib/saas-billing/agency-webhook-bridge", async () => {
  const real = await vi.importActual<
    typeof import("@backend/lib/saas-billing/agency-webhook-bridge")
  >("@backend/lib/saas-billing/agency-webhook-bridge");
  return {
    isSaasOnlyTopic: real.isSaasOnlyTopic,
    forwardMercadoPagoNotification: (...a: unknown[]) => forward(...a),
  };
});

const { PagamentosController } = await import("./pagamentos.controller");
const controller = new PagamentosController();

const SIG = "ts=1800000000,v1=" + "a".repeat(64);
const webhook = (type: string, dataId = "123456789") =>
  controller.webhook(
    { id: "evt-1", type, data: { id: dataId } },
    dataId,
    undefined,
    type,
    SIG,
    "req-1",
  );

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("webhook da agência com notificação do SaaS (Bug-030)", () => {
  it("Pix do SaaS: repassa, responde 200 e NÃO procura order nem gera CRITICAL", async () => {
    forward.mockResolvedValue({ kind: "saas", ok: true, duplicate: false });
    await expect(webhook("payment")).resolves.toEqual({ ok: true });
    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward.mock.calls[0][1]).toMatchObject({
      type: "payment",
      dataId: "123456789",
      signature: { ts: "1800000000" },
    });
    expect(getPayment).not.toHaveBeenCalled();
    expect(logCritical).not.toHaveBeenCalled();
  });

  it("falha ao processar a do SaaS: 503 para o MP tentar de novo", async () => {
    forward.mockResolvedValue({ kind: "saas", ok: false, duplicate: false });
    await expect(webhook("payment")).rejects.toMatchObject({ status: 503 });
    expect(logCritical).not.toHaveBeenCalled();
  });

  it("sem como classificar (MP fora do ar): 503, sem CRITICAL", async () => {
    forward.mockRejectedValue(new Error("provedor indisponível"));
    await expect(webhook("payment")).rejects.toMatchObject({ status: 503 });
    expect(getPayment).not.toHaveBeenCalled();
    expect(logCritical).not.toHaveBeenCalled();
  });

  it("preapproval é tópico do SaaS: não é mais ignorado na entrada", async () => {
    forward.mockResolvedValue({ kind: "saas", ok: true, duplicate: false });
    await expect(
      webhook("subscription_preapproval", "PRE1ABCD"),
    ).resolves.toEqual({ ok: true });
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it("order da agência continua no fluxo da agência", async () => {
    forward.mockResolvedValue({ kind: "not_saas" });
    getPayment.mockResolvedValue({ externalId: "ORD1", status: "approved" });
    applyGatewayResult.mockResolvedValue({ reference: "invoice:abc" });
    await expect(webhook("payment", "ORD1")).resolves.toEqual({ ok: true });
    expect(getPayment).toHaveBeenCalledWith("ORD1");
    expect(applyGatewayResult).toHaveBeenCalledTimes(1);
    expect(logCritical).not.toHaveBeenCalled();
  });

  it("notificação do tópico 'order' nem consulta o SaaS", async () => {
    getPayment.mockResolvedValue({ externalId: "ORD2", status: "approved" });
    applyGatewayResult.mockResolvedValue(null);
    await expect(webhook("order", "ORD2")).resolves.toEqual({ ok: true });
    expect(forward).not.toHaveBeenCalled();
  });

  it("nem order nem SaaS: WARN com id e tipo, sem CRITICAL", async () => {
    forward.mockResolvedValue({ kind: "not_saas" });
    getPayment.mockRejectedValue({ status: 404, message: "not found" });
    await expect(webhook("payment", "999")).resolves.toEqual({ ok: true });
    expect(logCritical).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "mercadopago-webhook-nao-reconhecida",
        metadata: { type: "payment", dataId: "999" },
      }),
    );
  });

  it("falha real da agência (não é 'não existe') continua CRITICAL", async () => {
    forward.mockResolvedValue({ kind: "not_saas" });
    getPayment.mockResolvedValue({ externalId: "ORD3", status: "approved" });
    applyGatewayResult.mockRejectedValue(new Error("banco fora"));
    await expect(webhook("payment", "ORD3")).resolves.toEqual({ ok: true });
    expect(logCritical).toHaveBeenCalledTimes(1);
  });
});
