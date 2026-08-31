/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção já documentada em `../contratos/repository.sign.integration.test.ts`
 * (concorrência/estado real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre `settleInvoiceFromApprovedPayment` (Fase 7.9 — observabilidade de
 * domínio em Pagamentos/Mercado Pago): a baixa da fatura em si sempre
 * acontece (idempotente); o que este teste prova é o log técnico CRITICAL
 * do catch silencioso de liberação de serviço avulso — sucesso não gera
 * nenhum, falha gera exatamente 1, sem nunca reverter a baixa da fatura.
 *
 * `activateServicesForPaidProposal` é mockada cirurgicamente (mesmo padrão
 * de `createInvoice` em
 * `../../app/api/painel/contratos/[id]/reprocessar-cobranca/route.integration.test.ts`)
 * — não preciso de um Service/ContractedService real pra testar o
 * roteamento do log, só o resultado sucesso/falha dessa função.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.settlement.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa dos outros testes de integração deste fluxo:
// cobranca/repository.ts importa (via propostas/contratos) spaces/server,
// que puxa next/headers + @/auth — quebra fora do runtime de requisição do
// Next.js. Nenhum dos dois é chamado de fato (settleInvoiceFromApprovedPayment
// resolve `space` a partir do Invoice, nunca via cookie/sessão).
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

vi.mock("@/lib/contratos/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/contratos/repository")>();
  return {
    ...actual,
    activateServicesForPaidProposal: vi.fn(),
  };
});

vi.mock("@/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";
import type { ProposalItem } from "@/lib/propostas/types";
import { activateServicesForPaidProposal } from "@/lib/contratos/repository";
import { logCritical } from "@/lib/observability/logger";
import type { PaymentResult } from "@/lib/pagamentos/types";
import {
  settleInvoiceFromApprovedPayment,
  type InvoiceSettlementPayment,
} from "./repository";
import { resolveInvoiceCheckout } from "./gate";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const activateMock = activateServicesForPaidProposal as unknown as ReturnType<
  typeof vi.fn
>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

const createdInvoiceIds: string[] = [];
const createdPaymentIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Settlement ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(clientId: string, dealId?: string) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço avulso de teste",
    price: 500,
    billingType: "ONE_TIME",
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      dealId: dealId ?? null,
      shareToken: randomUUID(),
      title: `Proposta de teste (settlement) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: 500,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

function tomorrow(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d;
}

async function createTestInvoice(params: {
  clientId: string;
  proposalId: string;
  amount?: number;
  isInitialCharge?: boolean;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (settlement)",
      amount: params.amount ?? 500,
      dueDate: tomorrow(), // no prazo — entra no ramo de liberação de serviço
      status: "PENDING",
      shareToken: randomUUID(),
      isInitialCharge: params.isInitialCharge ?? false,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal de teste (settlement) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestPayment(
  invoiceId: string,
  amount = 500,
): Promise<InvoiceSettlementPayment> {
  const row = await prisma.payment.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      provider: "mercadopago",
      externalId: `ORD${randomUUID().replace(/-/g, "")}`,
      status: "approved",
      amount,
      currency: "BRL",
      description: "Fatura de teste (settlement)",
      method: "pix",
      reference: `invoice:${invoiceId}`,
    },
  });
  createdPaymentIds.push(row.id);
  return {
    id: row.id,
    tenantId: row.tenantId,
    space: row.space,
    provider: row.provider,
    externalId: row.externalId,
    reference: row.reference,
    status: row.status,
    amount: Number(row.amount),
    currency: row.currency,
    method: row.method,
  };
}

function verifiedPayment(
  payment: InvoiceSettlementPayment,
  overrides: Partial<PaymentResult> = {},
): PaymentResult {
  return {
    externalId: payment.externalId!,
    status: "approved",
    amount: payment.amount,
    paidAmount: payment.amount,
    currency: payment.currency,
    reference: payment.reference?.replace(/[^A-Za-z0-9_-]/g, ""),
    method: payment.method ?? undefined,
    ...overrides,
  };
}

async function cleanup() {
  const invoiceIds = createdInvoiceIds.splice(0);
  const paymentIds = createdPaymentIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);

  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }
  if (proposalIds.length) {
    await prisma.commercialFlowEvent
      .deleteMany({ where: { proposalId: { in: proposalIds } } })
      .catch(() => undefined);
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
}

afterEach(async () => {
  vi.clearAllMocks();
  await cleanup();
});

describe("settleInvoiceFromApprovedPayment — validação e concorrência", () => {
  it("pagamento aprovado correto baixa a Invoice uma única vez", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment),
    );

    expect(result).toBe(true);
    const updated = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(updated.status).toBe("PAID");
    expect(updated.paymentId).toBe(payment.id);
    expect(activateMock).toHaveBeenCalledTimes(1);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it.each([
    ["menor", 99.99],
    ["maior", 100.01],
  ])("pagamento aprovado %s que o esperado não baixa", async (_label, paid) => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment, { paidAmount: paid }),
    );

    expect(result).toBe(false);
    const unchanged = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(unchanged.status).toBe("PENDING");
    expect(unchanged.paymentId).toBeNull();
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment-settlement-validation",
        metadata: expect.objectContaining({
          reason: "payment_amount_mismatch",
        }),
      }),
    );
  });

  it("Payment criado por fluxo antigo com R$1 não liquida Invoice de R$100", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 1);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("pagamento approved sem total_paid_amount falha fechado", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    expect(
      await settleInvoiceFromApprovedPayment(
        payment,
        verifiedPayment(payment, { paidAmount: undefined }),
      ),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          reason: "payment_amount_mismatch",
        }),
      }),
    );
  });

  it("pagamento approved em moeda diferente de BRL não baixa", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    expect(
      await settleInvoiceFromApprovedPayment(
        payment,
        verifiedPayment(payment, { currency: "USD" }),
      ),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          reason: "payment_currency_mismatch",
        }),
      }),
    );
  });

  it("referência do provedor divergente não baixa", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment, { reference: "invoiceerrada" }),
    );

    expect(result).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("webhook duplicado e polling concorrente não duplicam a baixa nem os efeitos", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    const verified = verifiedPayment(payment);
    activateMock.mockResolvedValue(undefined);

    const results = await Promise.all([
      settleInvoiceFromApprovedPayment(payment, verified),
      settleInvoiceFromApprovedPayment(payment, verified),
    ]);
    const replay = await settleInvoiceFromApprovedPayment(payment, verified);

    expect(results).toEqual([true, true]);
    expect(replay).toBe(true);
    expect(activateMock).toHaveBeenCalledTimes(1);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("um Payment não pode liquidar outra Invoice", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const first = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const second = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(first.id);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);
    const forged = {
      ...payment,
      reference: `invoice:${second.id}`,
    };
    expect(
      await settleInvoiceFromApprovedPayment(forged, verifiedPayment(forged)),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: second.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("falha ao liberar serviço não reverte a baixa e gera CRITICAL seguro", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockRejectedValueOnce(new Error("falha simulada"));

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PAID");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment-settlement",
        metadata: expect.objectContaining({
          invoiceId: invoice.id,
          paymentIdExterno: payment.externalId,
        }),
      }),
    );
  });

  it("Fase 9-PR2: Invoice inicial paga via Mercado Pago avança o Deal pra WON (financial gate ponta a ponta)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it("Fase 9-PR2: Invoice NÃO-inicial paga sozinha não avança o Deal", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: false,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });
});

describe("resolveInvoiceCheckout — fonte canônica", () => {
  it("resolve valor/tenant/espaço pelo token e rejeita token inválido ou Invoice paga", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });

    const resolved = await resolveInvoiceCheckout(
      `invoice:${invoice.id}`,
      invoice.shareToken,
    );
    expect(resolved).toMatchObject({
      recognized: true,
      allowed: true,
      invoice: {
        id: invoice.id,
        tenantId: TENANT_ID,
        space: SPACE,
        amount: 100,
        currency: "BRL",
      },
    });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, "token-errado"),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, undefined),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });

    const otherInvoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    expect(
      await resolveInvoiceCheckout(
        `invoice:${invoice.id}`,
        otherInvoice.shareToken,
      ),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "PAID", paidAt: new Date() },
    });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, invoice.shareToken),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });
  });
});
