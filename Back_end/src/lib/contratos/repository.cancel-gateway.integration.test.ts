/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão de `../cobranca/repository.settlement.integration.test.ts` (Fase
 * 7.9). Cobre `cancelGatewayPaymentForInvoice` (Fase 7.9C — observabilidade
 * de domínio em Pagamentos/Mercado Pago) através do seu único ponto de
 * entrada público, `cancelContract` — a função em si não é exportada.
 *
 * Falha do cancelamento no gateway: `billing.cancel_failed` (comercial, já
 * existente) continua exatamente igual; agora complementado por exatamente
 * 1 `TechnicalLogEvent` CRITICAL. Sucesso e fatura já paga não geram
 * nenhum CRITICAL.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.cancel-gateway.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

vi.mock("@backend/lib/pagamentos", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/pagamentos")>();
  return {
    ...actual,
    gateway: { ...actual.gateway, cancelPayment: vi.fn() },
  };
});

vi.mock("@backend/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { gateway } from "@backend/lib/pagamentos";
import { logCritical } from "@backend/lib/observability/logger";
import { cancelContract } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const cancelPaymentMock = gateway.cancelPayment as unknown as ReturnType<
  typeof vi.fn
>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

const createdContractIds: string[] = [];
const createdClientIds: string[] = [];
const createdInvoiceIds: string[] = [];
const createdPaymentIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Cancel Gateway ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

function tomorrow(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d;
}

async function createSignedContract(clientId: string) {
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: `Contrato de teste (cancelamento) ${randomUUID()}`,
      duration: "MONTHLY",
      startDate: new Date(),
      endDate: tomorrow(),
      content: "Conteúdo de teste.",
      status: "SIGNED",
    },
  });
  createdContractIds.push(contract.id);
  return contract;
}

async function createPendingInvoiceWithGatewayPayment(params: {
  clientId: string;
  contractId: string;
  invoiceStatus?: "PENDING" | "PAID";
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      contractId: params.contractId,
      type: "RECEIVABLE",
      description: "Fatura de teste (cancelamento no gateway)",
      amount: 500,
      dueDate: tomorrow(),
      status: params.invoiceStatus ?? "PENDING",
    },
  });
  createdInvoiceIds.push(invoice.id);

  const externalId = `mp-ext-${randomUUID()}`;
  const payment = await prisma.payment.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      status: "pending",
      amount: 500,
      reference: `invoice:${invoice.id}`,
    },
  });
  createdPaymentIds.push(payment.id);
  return { invoice, payment, externalId };
}

async function cleanup() {
  const contractIds = createdContractIds.splice(0);
  const invoiceIds = createdInvoiceIds.splice(0);
  const paymentIds = createdPaymentIds.splice(0);
  const clientIds = createdClientIds.splice(0);

  if (paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (contractIds.length) {
    await prisma.commercialFlowEvent
      .deleteMany({ where: { contractId: { in: contractIds } } })
      .catch(() => undefined);
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
}

afterEach(async () => {
  vi.clearAllMocks();
  await cleanup();
});

describe("cancelGatewayPaymentForInvoice (via cancelContract) — observabilidade (Fase 7.9C)", () => {
  it("1. cancelamento externo falha → Invoice CANCELLED, billing.cancel_failed mantido, exatamente 1 CRITICAL", async () => {
    const client = await createTestClient();
    const contract = await createSignedContract(client.id);
    const { invoice, externalId } =
      await createPendingInvoiceWithGatewayPayment({
        clientId: client.id,
        contractId: contract.id,
      });
    cancelPaymentMock.mockRejectedValueOnce(
      new Error("falha simulada no cancelamento do gateway"),
    );

    const result = await cancelContract(contract.id, { spaceOverride: SPACE });

    expect(result.cancelledInvoices).toBe(1);
    const updatedInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(updatedInvoice.status).toBe("CANCELLED");

    const commercialEvents = await prisma.commercialFlowEvent.findMany({
      where: { contractId: contract.id, type: "billing.cancel_failed" },
    });
    expect(commercialEvents).toHaveLength(1);

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const input = logCriticalMock.mock.calls[0][0];
    expect(input.scope).toBe("pagamentos");
    expect(input.action).toBe("gateway-payment");
    expect(input.space).toBe(SPACE);
    expect(input.metadata).toMatchObject({
      invoiceId: invoice.id,
      contractId: contract.id,
      externalPaymentId: externalId,
    });
  });

  it("2. cancelamento externo com sucesso → billing.cancelled, nenhum CRITICAL", async () => {
    const client = await createTestClient();
    const contract = await createSignedContract(client.id);
    await createPendingInvoiceWithGatewayPayment({
      clientId: client.id,
      contractId: contract.id,
    });
    cancelPaymentMock.mockResolvedValueOnce({
      externalId: "mp-cancel-ok",
      status: "cancelled",
    });

    await cancelContract(contract.id, { spaceOverride: SPACE });

    const commercialEvents = await prisma.commercialFlowEvent.findMany({
      where: { contractId: contract.id, type: "billing.cancelled" },
    });
    expect(commercialEvents).toHaveLength(1);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("3. fatura já PAGA no momento do cancelamento → billing.cancel_failed (estado esperado), nenhum CRITICAL", async () => {
    const client = await createTestClient();
    const contract = await createSignedContract(client.id);
    await createPendingInvoiceWithGatewayPayment({
      clientId: client.id,
      contractId: contract.id,
      invoiceStatus: "PAID",
    });

    const result = await cancelContract(contract.id, { spaceOverride: SPACE });

    // Fatura paga não é cancelada — só a rota de "já paga" é registrada.
    expect(result.cancelledInvoices).toBe(0);
    expect(result.paidInvoices).toBe(1);

    const commercialEvents = await prisma.commercialFlowEvent.findMany({
      where: { contractId: contract.id, type: "billing.cancel_failed" },
    });
    expect(commercialEvents).toHaveLength(1);
    expect(commercialEvents[0].message).toContain("já estava PAGA");

    // Estado de negócio esperado — nunca chega a chamar o gateway nem gera log técnico.
    expect(cancelPaymentMock).not.toHaveBeenCalled();
    expect(logCriticalMock).not.toHaveBeenCalled();
  });
});
