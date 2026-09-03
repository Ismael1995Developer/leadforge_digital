/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../propostas/repository.accept.integration.test.ts`.
 *
 * PR9C (itens 6/7/12): prova que os dois reconciliadores só reparam o que
 * realmente falta (nunca duplicam Contract/Invoice/o avanço de Deal), e que
 * rodar 2 reconciliadores concorrentes pro MESMO registro nunca duplica
 * nada — reusam os MESMOS caminhos idempotentes do fluxo normal
 * (`ensureAcceptedProposalArtifacts`, `advanceDealAfterInitialChargeSettled`).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reconciliacao.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
// Aceite recorrente gera e TENTA enviar o contrato por e-mail
// (generateAndSendContractForAccepted) — sem SMTP configurado em teste,
// mesma justificativa/mock de repository.accept.integration.test.ts.
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { ProposalItem } from "@/lib/propostas/types";
import {
  reconcileAcceptedProposals,
  reconcilePaidInitialCharges,
} from "./reconciliacao";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdInvoiceIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Reconciliação ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      ...overrides,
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
      title: `Deal de teste (reconciliação) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

/** Cria a Proposal já ACCEPTED direto no banco — simula o crash entre o
 * commit do status e os efeitos pós-commit (Invoice/Contract) nunca terem
 * rodado, sem passar por `acceptOrDeclineProposal`/`updateProposal`. */
async function createAcceptedProposal(params: {
  clientId: string;
  dealId?: string;
  billingType: "ONE_TIME" | "RECURRING";
  price: number;
}) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço de teste",
    price: params.price,
    billingType: params.billingType,
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      dealId: params.dealId ?? null,
      shareToken: randomUUID(),
      title: `Proposta de teste (reconciliação) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: params.price,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function createInitialChargeInvoice(params: {
  clientId: string;
  proposalId: string;
  status: "PENDING" | "PAID";
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (reconciliação)",
      amount: 500,
      dueDate: new Date(),
      status: params.status,
      shareToken: randomUUID(),
      isInitialCharge: true,
      paidAt: params.status === "PAID" ? new Date() : null,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function cleanup() {
  const proposalIds = createdProposalIds.splice(0);
  const invoiceIds = createdInvoiceIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);

  if (proposalIds.length || dealIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: {
        OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
      },
    });
  }
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (proposalIds.length) {
    await prisma.invoice.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.contract.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
}

afterEach(async () => {
  await cleanup();
});

describe("reconcileAcceptedProposals — PR9C item 6/12 (A/B/C)", () => {
  it("A. proposta recorrente ACCEPTED com Contract já criado pelo fluxo normal: reconciliador é no-op, nunca duplica o Contract", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 2000,
    });
    // Simula o fluxo normal já ter criado o Contract corretamente.
    await prisma.contract.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        proposalId: proposal.id,
        shareToken: randomUUID(),
        title: proposal.title,
        duration: "YEARLY",
        startDate: new Date(),
        endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        totalValue: 2000,
        content: "contrato de teste",
      },
    });

    // O scan é tenant+space inteiro (é assim que o cron roda de verdade) —
    // a asserção robusta contra pollution de outros arquivos de teste
    // rodando em paralelo é o desfecho DESTA Proposal (Contract nunca
    // duplicado), não o agregado exato de `summary`.
    const summary = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 50,
    });
    expect(summary.failed).toBe(0);

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);
  });

  it("B. proposta avulsa ACCEPTED com Invoice já criada pelo fluxo normal: reconciliador é no-op, nunca duplica a Invoice", async () => {
    const client = await createTestClient();
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });
    await createInitialChargeInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      status: "PENDING",
    });

    // Mesma ressalva do teste A sobre o scan ser tenant+space inteiro.
    const summary = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 50,
    });
    expect(summary.failed).toBe(0);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
  });

  it("C1. 2 reconciliadores simultâneos numa Proposal recorrente ACCEPTED sem Contract: exatamente 1 Contract é criado", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 3000,
    });

    const results = await Promise.all([
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
    ]);
    expect(results.every((r) => r.failed === 0)).toBe(true);

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);
  });

  it("C2. 2 reconciliadores simultâneos numa Proposal avulsa ACCEPTED sem Invoice: exatamente 1 Invoice é criada", async () => {
    const client = await createTestClient();
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 800,
    });

    const results = await Promise.all([
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
    ]);
    expect(results.every((r) => r.failed === 0)).toBe(true);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
  });
});

describe("reconcilePaidInitialCharges — PR9C item 7/12 (D/E)", () => {
  it("D. Invoice de cobrança inicial já PAID + Deal ainda não WON: reconciliador avança o Deal pra WON", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 500,
    });
    await createInitialChargeInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      status: "PAID",
    });

    const before = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(before.stage).not.toBe("WON");

    // `limit`/tenantId+space são deliberadamente amplos (é assim que o cron
    // roda de verdade) — outros arquivos de teste rodando em paralelo no
    // MESMO Postgres de dev podem ter suas próprias Invoices/Deals nesse
    // mesmo tenant+space candidatos ao mesmo scan; por isso a asserção
    // robusta aqui é o desfecho do Deal DESTE teste, não a contagem
    // agregada do resumo (`repaired` pode ser >= 1).
    const summary = await reconcilePaidInitialCharges({
      space: SPACE,
      limit: 50,
    });
    expect(summary.repaired).toBeGreaterThanOrEqual(1);
    expect(summary.failed).toBe(0);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).toBe("WON");
  });

  it("E. 2 reconciliadores financeiros simultâneos pro MESMO Deal preso: WON exatamente 1x (deal.stage_changed 1x)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 500,
    });
    await createInitialChargeInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      status: "PAID",
    });

    const results = await Promise.all([
      reconcilePaidInitialCharges({ space: SPACE, limit: 50 }),
      reconcilePaidInitialCharges({ space: SPACE, limit: 50 }),
    ]);
    expect(results.every((r) => r.failed === 0)).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).toBe("WON");

    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });

  it("Deal já WON: reconciliador é no-op (não reprocessa, não duplica o evento)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 500,
    });
    await createInitialChargeInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      status: "PAID",
    });
    await reconcilePaidInitialCharges({ space: SPACE, limit: 50 });
    const wonOnce = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(wonOnce.stage).toBe("WON");

    // Mesma ressalva da asserção agregada do teste D: `noop` conta o scan
    // inteiro do tenant+space (pode incluir candidatos de outros arquivos
    // rodando em paralelo) — a asserção robusta é o Deal DESTE teste nunca
    // reprocessar (nenhum 2º `deal.stage_changed`), não o agregado exato.
    const summary = await reconcilePaidInitialCharges({
      space: SPACE,
      limit: 50,
    });
    expect(summary.failed).toBe(0);

    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });
});
