/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto
 * (concorrência real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre `advanceDealAfterInitialChargeSettled` (Client Activation/Conversion,
 * Fase 9-PR2) — o financial gate que decide quando um Deal vira Ganho: só
 * depois que TODAS as Invoices marcadas `isInitialCharge: true` da mesma
 * proposta estiverem PAID. Nunca por heurística de "qualquer Invoice PAID",
 * nunca por data/lineType/ordem/valor — só o marcador persistido na criação.
 *
 * Exercita a função diretamente (sem passar pelo webhook do Mercado Pago ou
 * por `markPaid`, já cobertos ponta a ponta em
 * `../cobranca/repository.settlement.integration.test.ts` e
 * `../financeiro/repository.markPaid.integration.test.ts`) — aqui o foco é
 * a matriz completa do gate em si: zero/uma/duas invoices iniciais,
 * PENDING/PAID/CANCELLED, ausência de dealId, idempotência e concorrência.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.deal-advance.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa dos demais testes de integração deste fluxo:
// crm/repository.ts importa spaces/server e tenant/context, que puxam
// next/headers + @/auth — server-only, fora do runtime de requisição do
// Next.js. advanceDealAfterInitialChargeSettled/markDealWon resolvem tudo
// por proposalId/dealId explícitos, nunca por cookie/sessão.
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
import type { SpaceId } from "@backend/lib/spaces/config";
import type { InvoiceStatus } from "@prisma/client";
import { advanceDealAfterInitialChargeSettled } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdInvoiceIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Deal Advance ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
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
      title: `Deal de teste (advance) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestProposal(clientId: string, dealId: string | null) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      dealId,
      shareToken: randomUUID(),
      title: `Proposta de teste (advance) ${randomUUID()}`,
      items: [],
      total: 500,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function createTestInvoice(params: {
  clientId: string;
  proposalId: string;
  isInitialCharge: boolean;
  status?: InvoiceStatus;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (advance)",
      amount: 500,
      dueDate: new Date(),
      status: params.status ?? "PENDING",
      shareToken: randomUUID(),
      isInitialCharge: params.isInitialCharge,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

afterEach(async () => {
  const invoiceIds = createdInvoiceIds.splice(0);
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  const proposalIds = createdProposalIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  if (proposalIds.length || dealIds.length) {
    // markDealWon/logCommercialEvent loga "deal.stage_changed" com dealId,
    // não proposalId — sem o OR aqui esses eventos ficam órfãos.
    await prisma.commercialFlowEvent
      .deleteMany({
        where: {
          OR: [
            { proposalId: { in: proposalIds } },
            { dealId: { in: dealIds } },
          ],
        },
      })
      .catch(() => undefined);
  }
  if (proposalIds.length) {
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  vi.restoreAllMocks();
});

describe("advanceDealAfterInitialChargeSettled — financial gate (Fase 9-PR2)", () => {
  it("1 invoice inicial PAID → Deal vira WON", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it("1 invoice inicial PENDING → Deal não muda", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PENDING",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("2 invoices iniciais (híbrido), só 1 PAID → Deal não muda; as 2 PAID → WON", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const setup = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });
    const recurring = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PENDING",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    let dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");

    await prisma.invoice.update({
      where: { id: recurring.id },
      data: { status: "PAID" },
    });
    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    dealAfter = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(dealAfter.stage).toBe("WON");
    expect(setup.isInitialCharge).toBe(true);
  });

  it("invoice NÃO-inicial PAID sozinha não avança o Deal — guarda contra 'qualquer PAID ⇒ WON'", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    // Inicial ainda pendente...
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PENDING",
    });
    // ...mas uma linha não-inicial (ex.: ocorrência futura da série) já paga.
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: false,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("invoice inicial CANCELLED → fail closed, nunca ganha automaticamente", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "CANCELLED",
    });
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("zero invoices iniciais → no-op (fail closed)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: false,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("Proposal sem dealId → no-op silencioso, nunca lança", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id, null);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    await expect(
      advanceDealAfterInitialChargeSettled({
        proposalId: proposal.id,
        tenantId: TENANT_ID,
        space: SPACE,
      }),
    ).resolves.toBeUndefined();
  });

  it("proposalId inexistente → no-op silencioso, nunca lança", async () => {
    await expect(
      advanceDealAfterInitialChargeSettled({
        proposalId: randomUUID(),
        tenantId: TENANT_ID,
        space: SPACE,
      }),
    ).resolves.toBeUndefined();
  });

  it("chamada 2x seguidas → idempotente, sem erro na segunda", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it("concorrência: duas chamadas quase simultâneas (2 invoices iniciais pagas quase ao mesmo tempo) só produzem 1 transição efetiva", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    // Simula os dois webhooks (um por invoice) chegando quase juntos: ambos
    // veem as duas invoices já PAID e disputam a mesma transição pra WON.
    await Promise.all([
      advanceDealAfterInitialChargeSettled({
        proposalId: proposal.id,
        tenantId: TENANT_ID,
        space: SPACE,
      }),
      advanceDealAfterInitialChargeSettled({
        proposalId: proposal.id,
        tenantId: TENANT_ID,
        space: SPACE,
      }),
    ]);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");

    // O que a corrida não pode fazer é duplicar o evento de mudança de etapa
    // (side effect não-idempotente por si só) — só uma das duas chamadas
    // pode ter realmente "ganho a corrida" no updateMany condicional.
    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });
});

describe("advanceDealAfterInitialChargeSettled — escopo tenant/space (revisão pós-#245)", () => {
  const OTHER_TENANT = "outro-tenant";
  const OTHER_SPACE: SpaceId = "solar";

  it("Proposal de outro tenant → no-op, nunca ganha o Deal do tenant errado", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    // Proposal criada FORA do tenant que a chamada informa — mesmo com Deal
    // e Invoice inicial PAID reais, a busca escopada não encontra a Proposal.
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: OTHER_TENANT,
        space: SPACE,
        clientId: client.id,
        dealId: deal.id,
        shareToken: randomUUID(),
        title: `Proposta de outro tenant ${randomUUID()}`,
        items: [],
        total: 500,
        status: "ACCEPTED",
      },
    });
    createdProposalIds.push(proposal.id);
    await prisma.invoice.create({
      data: {
        tenantId: OTHER_TENANT,
        space: SPACE,
        clientId: client.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        description: "Fatura de outro tenant",
        amount: 500,
        dueDate: new Date(),
        status: "PAID",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("Proposal de outro space → no-op, nunca ganha o Deal do space errado", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: OTHER_SPACE,
        clientId: client.id,
        dealId: deal.id,
        shareToken: randomUUID(),
        title: `Proposta de outro space ${randomUUID()}`,
        items: [],
        total: 500,
        status: "ACCEPTED",
      },
    });
    createdProposalIds.push(proposal.id);
    await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: OTHER_SPACE,
        clientId: client.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        description: "Fatura de outro space",
        amount: 500,
        dueDate: new Date(),
        status: "PAID",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("Invoice inicial de outro scope não conta pro gate, mesmo com a Proposal certa", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    // A ÚNICA invoice inicial está em outro tenant — mesma proposalId (soft-FK
    // sem @relation não impede isso numa inconsistência de dados), mas o
    // filtro por tenant/space da própria consulta a exclui do gate.
    const invoice = await prisma.invoice.create({
      data: {
        tenantId: OTHER_TENANT,
        space: SPACE,
        clientId: client.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        description: "Fatura inicial de outro tenant",
        amount: 500,
        dueDate: new Date(),
        status: "PAID",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });
    createdInvoiceIds.push(invoice.id);

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });

  it("Deal apontado pelo soft-FK em outro scope → fail closed, nunca ganha", async () => {
    const client = await createTestClient();
    // Deal real, mas em outro tenant — Proposal.dealId (soft-FK, sem
    // @relation) aponta pra ele mesmo assim, simulando uma inconsistência.
    const crossScopeDeal = await prisma.deal.create({
      data: {
        tenantId: OTHER_TENANT,
        space: SPACE,
        title: `Deal de outro tenant ${randomUUID()}`,
        clientId: client.id,
        stage: "PROPOSAL_SENT",
      },
    });
    createdDealIds.push(crossScopeDeal.id);
    const proposal = await createTestProposal(client.id, crossScopeDeal.id);
    await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
      status: "PAID",
    });

    await advanceDealAfterInitialChargeSettled({
      proposalId: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: crossScopeDeal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });
});
