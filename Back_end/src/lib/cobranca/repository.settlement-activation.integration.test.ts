/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.settlement.integration.test.ts`.
 *
 * Diferente daquele arquivo, este NÃO mocka `activateServicesForPaidProposal`
 * (hotfix pós-#281, item 5: "escrever um teste REAL de ativação — não
 * mockar `activateServicesForPaidProposal` neste teste"). Prova, com Service/
 * ActivityTemplate/ContractedService/Task reais, que o novo lock advisory
 * `proposal-service-activation` (contratos/repository.ts) serializa a
 * decisão inteira: duas chamadas concorrentes (direta e via replay do MESMO
 * Payment) nunca duplicam `ContractedService` nem o conjunto de `Task`
 * gerado pelos templates da proposta.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.settlement-activation.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa do arquivo irmão: a cadeia de imports puxa
// spaces/server -> next/headers + @/auth, fora do runtime de requisição.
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { ProposalItem } from "@backend/lib/propostas/types";
import { activateServicesForPaidProposal } from "@backend/lib/contratos/repository";
import type { PaymentResult } from "@backend/lib/pagamentos/types";
import {
  settleInvoiceFromApprovedPayment,
  type InvoiceSettlementPayment,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdInvoiceIds: string[] = [];
const createdPaymentIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdServiceIds: string[] = [];
const createdActivityTemplateIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Ativação Real ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal de teste (ativação real) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

/** Service real + 2 ActivityTemplate reais — gera um conjunto de Tasks. */
async function createTestServiceWithTemplates() {
  const service = await prisma.service.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Serviço de teste (ativação real) ${randomUUID()}`,
    },
  });
  createdServiceIds.push(service.id);

  const templates = await Promise.all(
    [0, 1].map((order) =>
      prisma.activityTemplate.create({
        data: {
          tenantId: TENANT_ID,
          serviceId: service.id,
          title: `Atividade ${order + 1} do serviço de teste`,
          dayOffset: order,
          order,
        },
      }),
    ),
  );
  createdActivityTemplateIds.push(...templates.map((t) => t.id));
  return service;
}

async function createTestProposal(
  clientId: string,
  serviceId: string,
  dealId?: string,
) {
  const item: ProposalItem = {
    kind: "service",
    refId: serviceId,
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
      title: `Proposta de teste (ativação real) ${randomUUID()}`,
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
  isInitialCharge?: boolean;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (ativação real)",
      amount: 500,
      dueDate: tomorrow(),
      status: "PENDING",
      shareToken: randomUUID(),
      isInitialCharge: params.isInitialCharge ?? false,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function createTestPayment(
  invoiceId: string,
): Promise<InvoiceSettlementPayment> {
  const row = await prisma.payment.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      provider: "mercadopago",
      externalId: `ORD${randomUUID().replace(/-/g, "")}`,
      status: "approved",
      amount: 500,
      currency: "BRL",
      description: "Fatura de teste (ativação real)",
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
  const dealIds = createdDealIds.splice(0);
  const serviceIds = createdServiceIds.splice(0);
  const templateIds = createdActivityTemplateIds.splice(0);

  if (proposalIds.length) {
    await prisma.task.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.contractedService.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
  }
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
  if (dealIds.length) {
    await prisma.commercialFlowEvent
      .deleteMany({ where: { dealId: { in: dealIds } } })
      .catch(() => undefined);
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (templateIds.length) {
    await prisma.activityTemplate.deleteMany({
      where: { id: { in: templateIds } },
    });
  }
  if (serviceIds.length) {
    await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
}

afterEach(async () => {
  vi.clearAllMocks();
  await cleanup();
});

describe("hotfix pós-#281 — ativação REAL de serviço/tarefas sob concorrência (item 2/5/14-A/14-D)", () => {
  it("duas chamadas concorrentes de activateServicesForPaidProposal pra MESMA Proposal não duplicam ContractedService nem o conjunto de Task (lock advisory novo)", async () => {
    const client = await createTestClient();
    const service = await createTestServiceWithTemplates();
    const proposal = await createTestProposal(client.id, service.id);

    await Promise.all([
      activateServicesForPaidProposal(proposal.id, SPACE, new Date()),
      activateServicesForPaidProposal(proposal.id, SPACE, new Date()),
    ]);

    const contractedServices = await prisma.contractedService.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(contractedServices).toHaveLength(1);

    const tasks = await prisma.task.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(tasks).toHaveLength(2); // 1 por ActivityTemplate criado no fixture
  });

  it("replay concorrente do MESMO Payment (settleInvoiceFromApprovedPayment, ativação REAL) não duplica ContractedService/Task e o Deal fica WON exatamente 1x", async () => {
    const client = await createTestClient();
    const service = await createTestServiceWithTemplates();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, service.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    const payment = await createTestPayment(invoice.id);
    const verified = verifiedPayment(payment);

    const results = await Promise.all([
      settleInvoiceFromApprovedPayment(payment, verified),
      settleInvoiceFromApprovedPayment(payment, verified),
    ]);
    expect(results).toEqual([true, true]);

    const finalInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(finalInvoice.status).toBe("PAID");
    expect(finalInvoice.paymentId).toBe(payment.id);

    const contractedServices = await prisma.contractedService.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(contractedServices).toHaveLength(1);

    // 2 Tasks dos ActivityTemplate do serviço + 1 Task de Kickoff (PR11,
    // `ensureKickoffTaskAfterWon` via `markDealWon` — o Deal fica WON e o
    // Client (LEAD por padrão) ativa nesta mesma liquidação). O replay
    // concorrente do MESMO Payment não duplica nenhuma das duas origens:
    // se duplicasse a Kickoff, este length seria 4, não 3.
    const tasks = await prisma.task.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(tasks).toHaveLength(3);

    const kickoffTasks = tasks.filter((t) => t.type === "MEETING");
    expect(kickoffTasks).toHaveLength(1);
    expect(kickoffTasks[0].clientId).toBe(client.id);
    expect(kickoffTasks[0].dealId).toBe(deal.id);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).toBe("ACTIVE");
    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });
});
