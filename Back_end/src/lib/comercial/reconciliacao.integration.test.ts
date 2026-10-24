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
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
// Aceite recorrente gera e TENTA enviar o contrato por e-mail
// (generateAndSendContractForAccepted) — sem SMTP configurado em teste,
// mesma justificativa/mock de repository.accept.integration.test.ts.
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
import type { ProposalItem } from "@backend/lib/propostas/types";
import {
  getProposal,
  ensureAcceptedProposalArtifacts,
  syncInvoicesForSignedContract,
} from "@backend/lib/propostas/repository";
import { sendEmail } from "@backend/lib/email/sender";
import {
  reconcileAcceptedProposals,
  reconcilePaidInitialCharges,
  reconcileMissingKickoffTasks,
} from "./reconciliacao";
import { logCommercialEvent } from "./eventos";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdInvoiceIds: string[] = [];
const createdContractIds: string[] = [];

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
  const contractIds = createdContractIds.splice(0);

  if (proposalIds.length || dealIds.length || contractIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: {
        OR: [
          { proposalId: { in: proposalIds } },
          { dealId: { in: dealIds } },
          { contractId: { in: contractIds } },
        ],
      },
    });
  }
  if (clientIds.length) {
    await prisma.task.deleteMany({ where: { clientId: { in: clientIds } } });
  }
  if (contractIds.length) {
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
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
  sendEmailMock.mockClear();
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

    // Não assertar `failed` agregado aqui: o scan é tenant+space inteiro
    // (por design — é assim que o cron roda de verdade), então sob
    // paralelismo de arquivos de teste (Postgres de dev compartilhado)
    // outra Proposal ACCEPTED de OUTRO arquivo pode ser limpa pelo próprio
    // `afterEach` dela bem no meio deste scan, contando como `failed`
    // nesta execução sem nenhuma relação com o Contract sob teste. A
    // asserção robusta é o desfecho da Proposal DESTE teste.
    await Promise.all([
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
    ]);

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

    // Mesma ressalva do teste C1 sobre o scan ser tenant+space inteiro.
    await Promise.all([
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
    ]);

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

describe("hotfix pós-#283 — corrida ACCEPTED → CANCELLED nunca cria artefato (item 3/9)", () => {
  it("one-time: Proposal cancelada CONCORRENTEMENTE (entre a seleção e o claim) nunca ganha Invoice, mesmo com um DTO obsoleto ainda dizendo ACCEPTED", async () => {
    const client = await createTestClient();
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });

    // Simula a leitura do reconciliador (ou de qualquer chamador) ANTES do
    // claim — snapshot legítimo, ACCEPTED no momento da leitura.
    const staleDto = await getProposal(proposal.id, SPACE);
    expect(staleDto?.status).toBe("ACCEPTED");

    // "B: operador cancela a Proposal" — ENTRE a seleção acima e o claim
    // abaixo, simulando exatamente a corrida do item 9.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "CANCELLED" },
    });

    // "A: reconciliador continua" — usa o DTO OBSOLETO (ainda ACCEPTED).
    // A releitura fresca sob o lock (`syncProposalInvoice`) precisa
    // detectar que não é mais ACCEPTED e recusar, mesmo com esse snapshot
    // desatualizado como entrada.
    const outcome = await ensureAcceptedProposalArtifacts(staleDto!, SPACE);
    expect(outcome.kind).toBe("not_applicable");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(0);

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.status).toBe("CANCELLED");
  });

  it("recurring: Proposal cancelada CONCORRENTEMENTE nunca ganha Contract, mesmo com um DTO obsoleto ainda dizendo ACCEPTED", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 2000,
    });

    const staleDto = await getProposal(proposal.id, SPACE);
    expect(staleDto?.status).toBe("ACCEPTED");

    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "CANCELLED" },
    });

    const outcome = await ensureAcceptedProposalArtifacts(staleDto!, SPACE);
    expect(outcome.kind).toBe("not_applicable");

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(0);
    expect(sendEmailMock).not.toHaveBeenCalled();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.status).toBe("CANCELLED");
  });
});

describe("hotfix pós-#283 — e-mail exactly-once na criação do Contract (item 5/10)", () => {
  it("2 reconciliadores simultâneos na MESMA Proposal recorrente ACCEPTED: Contract 1x, contract.generated 1x, envio inicial (transporte de e-mail) 1x — createContract NÃO é mockado", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 4000,
    });

    await Promise.all([
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
      reconcileAcceptedProposals({ space: SPACE, limit: 50 }),
    ]);

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);

    const generatedEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "contract.generated" },
    });
    expect(generatedEvents).toHaveLength(1);

    // Só o transporte de e-mail é mockado (topo do arquivo) — `createContract`
    // roda REAL. Exatamente 1 chamada prova que só a chamada vencedora do
    // lock `contract-create` envia; a perdedora vê `created:false` e nunca
    // chama `sendContract`/`sendEmail` de novo.
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });
});

describe("hotfix pós-#283 — unresolved nunca é reportado como reparado (item 6/7/11)", () => {
  it("Proposal recorrente ACCEPTED com cliente sem e-mail válido: Contract=0, repaired=0, failed=1 — corrigindo o e-mail e rodando de novo repara de verdade", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
      email: null,
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 2500,
    });

    const firstRun = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 50,
    });
    // `repaired`/`failed` agregados cobrem o tenant+space inteiro — sob
    // paralelismo de arquivos outra Proposal podia legitimamente ser
    // reparada na mesma janela. A asserção robusta e específica é o
    // desfecho DESTA Proposal logo abaixo (nenhum Contract criado).
    expect(firstRun.failed).toBeGreaterThanOrEqual(1);

    const contractsAfterFirst = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contractsAfterFirst).toHaveLength(0);

    // Corrige o dado inválido — a Proposal continua ACCEPTED o tempo todo,
    // nunca foi "marcada como resolvida" por engano na 1ª tentativa.
    await prisma.client.update({
      where: { id: client.id },
      data: { email: `corrigido-${randomUUID()}@example.com` },
    });

    const secondRun = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 50,
    });
    expect(secondRun.repaired).toBeGreaterThanOrEqual(1);

    const contractsAfterSecond = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contractsAfterSecond).toHaveLength(1);
  });
});

describe("hotfix pós-#283 — sem starvation, >50 registros (item 1/2/12)", () => {
  it("60 Proposals ACCEPTED (50 já com Invoice + 10 pendentes de verdade): com limit=5, o reconciliador atravessa os 50 no-ops e repara as 5 pendentes mais antigas dentre as 10", async () => {
    const client = await createTestClient();
    const doneIds = Array.from({ length: 50 }, () => randomUUID());
    const pendingIds = Array.from({ length: 10 }, () => randomUUID());

    const makeItem = (): Prisma.InputJsonValue =>
      [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste (starvation)",
          price: 100,
          billingType: "ONE_TIME",
        } satisfies ProposalItem,
      ] as unknown as Prisma.InputJsonValue;

    await prisma.proposal.createMany({
      data: doneIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        shareToken: randomUUID(),
        title: `Proposta done ${id}`,
        items: makeItem(),
        total: 100,
        status: "ACCEPTED" as const,
      })),
    });
    await prisma.proposal.createMany({
      data: pendingIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        shareToken: randomUUID(),
        title: `Proposta pending ${id}`,
        items: makeItem(),
        total: 100,
        status: "ACCEPTED" as const,
      })),
    });
    createdProposalIds.push(...doneIds, ...pendingIds);

    // Backdate os 50 "done" — garante ordenação determinística no keyset
    // (updatedAt ASC, id ASC), sem depender de timing/velocidade de insert.
    await prisma.$executeRawUnsafe(
      `UPDATE "Proposal" SET "updatedAt" = NOW() - INTERVAL '1 hour' WHERE id = ANY($1::text[])`,
      doneIds,
    );

    // Cada "done" já tem Invoice — nunca entra na lista de pendentes.
    const doneInvoices = doneIds.map((proposalId) => ({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      proposalId,
      type: "RECEIVABLE" as const,
      description: "Fatura já existente (starvation)",
      amount: 100,
      dueDate: new Date(),
      status: "PENDING" as const,
      shareToken: randomUUID(),
      isInitialCharge: true,
    }));
    await prisma.invoice.createMany({ data: doneInvoices });
    createdInvoiceIds.push(
      ...(
        await prisma.invoice.findMany({
          where: { proposalId: { in: doneIds } },
          select: { id: true },
        })
      ).map((i) => i.id),
    );

    // A versão ANTERIOR (`findMany({take: limit})` direto, sem paginação)
    // nunca sairia dos primeiros 50 — sempre os mesmos "done", pra sempre.
    const summary = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 5,
    });
    expect(summary.scanned).toBeGreaterThanOrEqual(60);

    // limit=5 tenta reparar só 5 dos 10 pendentes — QUAIS 5 depende do
    // desempate por `id` no keyset (todos os 10 têm o mesmo `updatedAt`,
    // criados no mesmo `createMany`; a identidade exata não é o que este
    // teste prova). O invariante real é: exatamente 5 dos 10 pendentes
    // ganharam Invoice (nem 0 — starvation nos 50 no-ops antigos — nem os
    // 10 de uma vez, já que `limit` precisa realmente capar a tentativa).
    const repairedInvoices = await prisma.invoice.findMany({
      where: { proposalId: { in: pendingIds } },
      select: { proposalId: true },
    });
    const repairedPendingIds = new Set(
      repairedInvoices.map((i) => i.proposalId),
    );
    expect(repairedPendingIds.size).toBe(5);
    for (const id of repairedPendingIds) {
      expect(pendingIds).toContain(id);
    }
  });

  it("50+ Invoices iniciais PAID cujo Deal já é WON + 3 mais novas com Deal preso: com limit=5, o reconciliador financeiro alcança e repara as 3 na MESMA execução", async () => {
    const client = await createTestClient();

    const wonCount = 50;
    const stuckCount = 3;
    const wonDealIds = Array.from({ length: wonCount }, () => randomUUID());
    const stuckDealIds = Array.from({ length: stuckCount }, () => randomUUID());
    const wonProposalIds = Array.from({ length: wonCount }, () => randomUUID());
    const stuckProposalIds = Array.from({ length: stuckCount }, () =>
      randomUUID(),
    );

    await prisma.deal.createMany({
      data: [
        ...wonDealIds.map((id) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          title: `Deal WON (starvation) ${id}`,
          clientId: client.id,
          stage: "WON" as const,
        })),
        ...stuckDealIds.map((id) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          title: `Deal preso (starvation) ${id}`,
          clientId: client.id,
          stage: "PROPOSAL_SENT" as const,
        })),
      ],
    });
    createdDealIds.push(...wonDealIds, ...stuckDealIds);

    const makeItem = (): Prisma.InputJsonValue =>
      [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste (starvation financeira)",
          price: 500,
          billingType: "ONE_TIME",
        } satisfies ProposalItem,
      ] as unknown as Prisma.InputJsonValue;

    await prisma.proposal.createMany({
      data: [
        ...wonProposalIds.map((id, i) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: client.id,
          dealId: wonDealIds[i],
          shareToken: randomUUID(),
          title: `Proposta WON ${id}`,
          items: makeItem(),
          total: 500,
          status: "ACCEPTED" as const,
        })),
        ...stuckProposalIds.map((id, i) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: client.id,
          dealId: stuckDealIds[i],
          shareToken: randomUUID(),
          title: `Proposta presa ${id}`,
          items: makeItem(),
          total: 500,
          status: "ACCEPTED" as const,
        })),
      ],
    });
    createdProposalIds.push(...wonProposalIds, ...stuckProposalIds);

    const wonInvoiceIds = wonProposalIds.map(() => randomUUID());
    const stuckInvoiceIds = stuckProposalIds.map(() => randomUUID());
    await prisma.invoice.createMany({
      data: [
        ...wonInvoiceIds.map((id, i) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: client.id,
          proposalId: wonProposalIds[i],
          type: "RECEIVABLE" as const,
          description: "Fatura inicial já WON (starvation)",
          amount: 500,
          dueDate: new Date(),
          status: "PAID" as const,
          paidAt: new Date(),
          shareToken: randomUUID(),
          isInitialCharge: true,
        })),
        ...stuckInvoiceIds.map((id, i) => ({
          id,
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: client.id,
          proposalId: stuckProposalIds[i],
          type: "RECEIVABLE" as const,
          description: "Fatura inicial presa (starvation)",
          amount: 500,
          dueDate: new Date(),
          status: "PAID" as const,
          paidAt: new Date(),
          shareToken: randomUUID(),
          isInitialCharge: true,
        })),
      ],
    });
    createdInvoiceIds.push(...wonInvoiceIds, ...stuckInvoiceIds);

    // Backdate as invoices "won" — determinístico, garante que ordenam
    // ANTES das "stuck" no keyset (updatedAt ASC, id ASC).
    await prisma.$executeRawUnsafe(
      `UPDATE "Invoice" SET "updatedAt" = NOW() - INTERVAL '1 hour' WHERE id = ANY($1::text[])`,
      wonInvoiceIds,
    );

    const summary = await reconcilePaidInitialCharges({
      space: SPACE,
      limit: 5,
    });
    expect(summary.scanned).toBeGreaterThanOrEqual(wonCount + stuckCount);

    const dealsAfter = await prisma.deal.findMany({
      where: { id: { in: stuckDealIds } },
      select: { stage: true },
    });
    expect(dealsAfter.every((d) => d.stage === "WON")).toBe(true);
  });
});

describe("hotfix pós-#284 — PENDING tem que significar REPARÁVEL (item 6/11)", () => {
  it("55 Proposals recorrentes ACCEPTED unresolved (cliente sem e-mail/CPF-CNPJ) + 5 válidas depois: com limit << 55, o reconciliador atravessa as 55 unresolved e cria Contract SÓ nas 5 válidas, na MESMA execução", async () => {
    const unresolvedCount = 55;
    const validCount = 5;

    const unresolvedClientIds = Array.from({ length: unresolvedCount }, () =>
      randomUUID(),
    );
    const unresolvedProposalIds = unresolvedClientIds.map(() => randomUUID());
    const validClientIds = Array.from({ length: validCount }, () =>
      randomUUID(),
    );
    const validProposalIds = validClientIds.map(() => randomUUID());

    // Clientes SEM e-mail válido e SEM CPF/CNPJ — os dois pré-requisitos
    // que `assertClientDataReadyForContract`/`isValidContractEmail`
    // exigem pra gerar contrato. Nenhum dos dois nunca vai se resolver
    // sozinho — são o caso `unresolved` central deste hotfix.
    await prisma.client.createMany({
      data: unresolvedClientIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente unresolved (starvation) ${id}`,
        email: null,
        personType: null,
        cpfCnpj: null,
      })),
    });
    await prisma.client.createMany({
      data: validClientIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente válido (starvation) ${id}`,
        email: `valido-${id}@example.com`,
        personType: "PJ",
        cpfCnpj: "00000000000191",
      })),
    });
    createdClientIds.push(...unresolvedClientIds, ...validClientIds);

    const makeRecurringItem = (): Prisma.InputJsonValue =>
      [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste (starvation unresolved)",
          price: 200,
          billingType: "RECURRING",
        } satisfies ProposalItem,
      ] as unknown as Prisma.InputJsonValue;

    await prisma.proposal.createMany({
      data: unresolvedProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: unresolvedClientIds[i],
        shareToken: randomUUID(),
        title: `Proposta unresolved ${id}`,
        items: makeRecurringItem(),
        total: 200,
        status: "ACCEPTED" as const,
      })),
    });
    await prisma.proposal.createMany({
      data: validProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: validClientIds[i],
        shareToken: randomUUID(),
        title: `Proposta válida ${id}`,
        items: makeRecurringItem(),
        total: 200,
        status: "ACCEPTED" as const,
      })),
    });
    createdProposalIds.push(...unresolvedProposalIds, ...validProposalIds);

    // Backdate as 55 unresolved — determinístico, garante que ordenam
    // ANTES das 5 válidas no keyset (updatedAt ASC, id ASC).
    await prisma.$executeRawUnsafe(
      `UPDATE "Proposal" SET "updatedAt" = NOW() - INTERVAL '1 hour' WHERE id = ANY($1::text[])`,
      unresolvedProposalIds,
    );

    // `limit` bem menor que as 55 unresolved (prova que o bug antigo —
    // `take(limit)` cru, sem triagem — teria zerado o repair aqui), mas
    // com folga sobre as 5 válidas: sob paralelismo de arquivos de teste
    // (Postgres de dev compartilhado), outra Proposal recorrente
    // genuinamente reparável de OUTRO arquivo pode ocupar 1-2 vagas do
    // mesmo scan tenant+space — a folga evita que isso empurre alguma das
    // 5 válidas DESTE teste pra fora do lote nesta execução.
    const summary = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 20,
    });
    expect(summary.scanned).toBeGreaterThanOrEqual(
      unresolvedCount + validCount,
    );
    // As 55 unresolved nunca "somem" — cada uma conta failed exatamente 1x
    // durante o próprio scan (preflight), nunca escondidas atrás do limit.
    expect(summary.failed).toBeGreaterThanOrEqual(unresolvedCount);
    expect(summary.repaired).toBeGreaterThanOrEqual(validCount);

    const unresolvedContracts = await prisma.contract.findMany({
      where: { proposalId: { in: unresolvedProposalIds } },
    });
    expect(unresolvedContracts).toHaveLength(0);

    const validContracts = await prisma.contract.findMany({
      where: { proposalId: { in: validProposalIds } },
    });
    expect(validContracts).toHaveLength(5);

    // Zero e-mail pras inválidas: `unresolvedContracts` vazio acima já
    // prova isso estruturalmente — `generateAndSendContractForAccepted`
    // só chama `sendContract`/`sendEmail` depois de `createContractWithOutcome`
    // ter criado o Contract (nunca acontece pras 55 sem e-mail/CPF-CNPJ).
    expect(sendEmailMock).toHaveBeenCalled();
  });

  it("55 Proposals com financial gate incompleto (2ª cobrança inicial PENDING ou CANCELLED) + 3 depois com gate completo: com limit=5, o reconciliador financeiro alcança e ganha as 3, nunca as 55 bloqueadas", async () => {
    const blockedCount = 55;
    const eligibleCount = 3;

    const blockedClientId = (await createTestClient()).id;
    const blockedDealIds = Array.from({ length: blockedCount }, () =>
      randomUUID(),
    );
    const blockedProposalIds = blockedDealIds.map(() => randomUUID());
    const blockedPaidInvoiceIds = blockedDealIds.map(() => randomUUID());
    const blockedSecondInvoiceIds = blockedDealIds.map(() => randomUUID());

    await prisma.deal.createMany({
      data: blockedDealIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Deal bloqueado (starvation financeira) ${id}`,
        clientId: blockedClientId,
        stage: "PROPOSAL_SENT" as const,
      })),
    });
    createdDealIds.push(...blockedDealIds);

    const makeItem = (): Prisma.InputJsonValue =>
      [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste (starvation financeira)",
          price: 300,
          billingType: "ONE_TIME",
        } satisfies ProposalItem,
      ] as unknown as Prisma.InputJsonValue;

    await prisma.proposal.createMany({
      data: blockedProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: blockedClientId,
        dealId: blockedDealIds[i],
        shareToken: randomUUID(),
        title: `Proposta bloqueada ${id}`,
        items: makeItem(),
        total: 300,
        status: "ACCEPTED" as const,
      })),
    });
    createdProposalIds.push(...blockedProposalIds);

    // A 1ª cobrança inicial de cada uma está PAID (é o que a torna
    // candidata na semente do scan) — a 2ª alterna PENDING/CANCELLED
    // (item 11: testar os dois), deixando o gate genuinamente incompleto.
    await prisma.invoice.createMany({
      data: blockedPaidInvoiceIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: blockedClientId,
        proposalId: blockedProposalIds[i],
        type: "RECEIVABLE" as const,
        description: "Cobrança inicial paga (starvation financeira)",
        amount: 150,
        dueDate: new Date(),
        status: "PAID" as const,
        paidAt: new Date(),
        shareToken: randomUUID(),
        isInitialCharge: true,
      })),
    });
    await prisma.invoice.createMany({
      data: blockedSecondInvoiceIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: blockedClientId,
        proposalId: blockedProposalIds[i],
        type: "RECEIVABLE" as const,
        description:
          "2ª cobrança inicial ainda não paga (starvation financeira)",
        amount: 150,
        dueDate: new Date(),
        status: i % 2 === 0 ? ("PENDING" as const) : ("CANCELLED" as const),
        shareToken: randomUUID(),
        isInitialCharge: true,
      })),
    });
    createdInvoiceIds.push(
      ...blockedPaidInvoiceIds,
      ...blockedSecondInvoiceIds,
    );

    // Backdate as invoices PAID bloqueadas — determinístico, garante que
    // ordenam ANTES das 3 elegíveis no keyset da semente do scan.
    await prisma.$executeRawUnsafe(
      `UPDATE "Invoice" SET "updatedAt" = NOW() - INTERVAL '1 hour' WHERE id = ANY($1::text[])`,
      blockedPaidInvoiceIds,
    );

    const eligibleClientId = (await createTestClient()).id;
    const eligibleDealIds = Array.from({ length: eligibleCount }, () =>
      randomUUID(),
    );
    const eligibleProposalIds = eligibleDealIds.map(() => randomUUID());
    const eligibleInvoiceIds = eligibleDealIds.map(() => randomUUID());

    await prisma.deal.createMany({
      data: eligibleDealIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Deal elegível (starvation financeira) ${id}`,
        clientId: eligibleClientId,
        stage: "PROPOSAL_SENT" as const,
      })),
    });
    createdDealIds.push(...eligibleDealIds);

    await prisma.proposal.createMany({
      data: eligibleProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: eligibleClientId,
        dealId: eligibleDealIds[i],
        shareToken: randomUUID(),
        title: `Proposta elegível ${id}`,
        items: makeItem(),
        total: 300,
        status: "ACCEPTED" as const,
      })),
    });
    createdProposalIds.push(...eligibleProposalIds);

    await prisma.invoice.createMany({
      data: eligibleInvoiceIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: eligibleClientId,
        proposalId: eligibleProposalIds[i],
        type: "RECEIVABLE" as const,
        description: "Cobrança inicial paga (elegível)",
        amount: 300,
        dueDate: new Date(),
        status: "PAID" as const,
        paidAt: new Date(),
        shareToken: randomUUID(),
        isInitialCharge: true,
      })),
    });
    createdInvoiceIds.push(...eligibleInvoiceIds);

    const summary = await reconcilePaidInitialCharges({
      space: SPACE,
      limit: 5,
    });
    expect(summary.scanned).toBeGreaterThanOrEqual(
      blockedCount + eligibleCount,
    );

    const blockedDealsAfter = await prisma.deal.findMany({
      where: { id: { in: blockedDealIds } },
      select: { stage: true },
    });
    expect(blockedDealsAfter.every((d) => d.stage !== "WON")).toBe(true);

    const eligibleDealsAfter = await prisma.deal.findMany({
      where: { id: { in: eligibleDealIds } },
      select: { stage: true },
    });
    expect(eligibleDealsAfter.every((d) => d.stage === "WON")).toBe(true);
  });
});

describe("hotfix pós-#285 — artifact lookup escopado + Client soft-deleted (item 1/2/3/4/5)", () => {
  it("cross-space Contract: um Contract em 'solar' com o MESMO proposalId (soft-FK inconsistente) nunca conta como artefato da Proposal recorrente de 'marketing'", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 2000,
    });

    // Cliente + Contract em OUTRO espaço, apontando pro MESMO proposalId —
    // soft-FK inconsistente proposital (Contract.proposalId não tem
    // @relation, nada no banco impede isso).
    const solarClient = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        companyName: `Cliente solar (cross-space) ${randomUUID()}`,
        email: `solar-${randomUUID()}@example.com`,
      },
    });
    createdClientIds.push(solarClient.id);
    const solarContract = await prisma.contract.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        clientId: solarClient.id,
        proposalId: proposal.id,
        shareToken: randomUUID(),
        title: "Contrato de outro espaço (cross-space)",
        duration: "YEARLY",
        startDate: new Date(),
        endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        totalValue: 2000,
        content: "contrato de outro espaço",
      },
    });

    await reconcileAcceptedProposals({ space: SPACE, limit: 50 });

    // O Contract de "solar" nunca é tocado — não é dele que este
    // reconciliador (escopado em "marketing") tem autoridade.
    const solarContractAfter = await prisma.contract.findUnique({
      where: { id: solarContract.id },
    });
    expect(solarContractAfter).not.toBeNull();
    expect(solarContractAfter?.space).toBe("solar");

    // O Contract CERTO, em "marketing", foi criado — o reconciliador nunca
    // aceitou o de "solar" como prova de que esta Proposal já tinha
    // artefato.
    const marketingContracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id, space: SPACE },
    });
    expect(marketingContracts).toHaveLength(1);

    // Nenhuma leitura cross-space duplicou nada: só existem os 2 Contracts
    // esperados no total (1 de cada espaço).
    const allContractsForProposal = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(allContractsForProposal).toHaveLength(2);
  });

  it("cross-space Invoice: uma Invoice em 'solar' com o MESMO proposalId nunca conta como artefato da Proposal avulsa de 'marketing'", async () => {
    const client = await createTestClient();
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });

    const solarClient = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        companyName: `Cliente solar (cross-space) ${randomUUID()}`,
        email: `solar-${randomUUID()}@example.com`,
      },
    });
    createdClientIds.push(solarClient.id);
    const solarInvoice = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        clientId: solarClient.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        description: "Fatura de outro espaço (cross-space)",
        amount: 500,
        dueDate: new Date(),
        status: "PENDING",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });

    await reconcileAcceptedProposals({ space: SPACE, limit: 50 });

    const solarInvoiceAfter = await prisma.invoice.findUnique({
      where: { id: solarInvoice.id },
    });
    expect(solarInvoiceAfter).not.toBeNull();
    expect(solarInvoiceAfter?.space).toBe("solar");

    const marketingInvoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id, space: SPACE },
    });
    expect(marketingInvoices).toHaveLength(1);

    const allInvoicesForProposal = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(allInvoicesForProposal).toHaveLength(2);
  });

  it("55 Proposals recorrentes ACCEPTED com Client soft-deleted + 5 válidas depois: as 55 nunca tentam createContract nem consomem o budget de repair, o scan alcança as 5 válidas", async () => {
    const deletedCount = 55;
    const validCount = 5;

    const deletedClientIds = Array.from({ length: deletedCount }, () =>
      randomUUID(),
    );
    const deletedProposalIds = deletedClientIds.map(() => randomUUID());
    const validClientIds = Array.from({ length: validCount }, () =>
      randomUUID(),
    );
    const validProposalIds = validClientIds.map(() => randomUUID());

    // Clientes válidos em TODOS os campos, mas soft-deleted — exatamente o
    // universo que `getClient` (e portanto `createContract`) nunca
    // encontra. O classificador precisa concluir "Cliente não encontrado"
    // (unresolved), nunca "repairable".
    await prisma.client.createMany({
      data: deletedClientIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente soft-deleted (starvation) ${id}`,
        email: `deletado-${id}@example.com`,
        personType: "PJ",
        cpfCnpj: "00000000000191",
      })),
    });
    await prisma.client.updateMany({
      where: { id: { in: deletedClientIds } },
      data: { deletedAt: new Date() },
    });
    await prisma.client.createMany({
      data: validClientIds.map((id) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente válido (starvation) ${id}`,
        email: `valido-${id}@example.com`,
        personType: "PJ",
        cpfCnpj: "00000000000191",
      })),
    });
    createdClientIds.push(...deletedClientIds, ...validClientIds);

    const makeRecurringItem = (): Prisma.InputJsonValue =>
      [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste (starvation Client deletado)",
          price: 200,
          billingType: "RECURRING",
        } satisfies ProposalItem,
      ] as unknown as Prisma.InputJsonValue;

    await prisma.proposal.createMany({
      data: deletedProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: deletedClientIds[i],
        shareToken: randomUUID(),
        title: `Proposta com Client deletado ${id}`,
        items: makeRecurringItem(),
        total: 200,
        status: "ACCEPTED" as const,
      })),
    });
    await prisma.proposal.createMany({
      data: validProposalIds.map((id, i) => ({
        id,
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: validClientIds[i],
        shareToken: randomUUID(),
        title: `Proposta válida ${id}`,
        items: makeRecurringItem(),
        total: 200,
        status: "ACCEPTED" as const,
      })),
    });
    createdProposalIds.push(...deletedProposalIds, ...validProposalIds);

    // Backdate as 55 com Client deletado — determinístico, garante que
    // ordenam ANTES das 5 válidas no keyset (updatedAt ASC, id ASC).
    await prisma.$executeRawUnsafe(
      `UPDATE "Proposal" SET "updatedAt" = NOW() - INTERVAL '1 hour' WHERE id = ANY($1::text[])`,
      deletedProposalIds,
    );

    // `limit` com folga sobre as 5 válidas (mesma ressalva de pollution
    // entre arquivos de teste da suíte de starvation unresolved).
    const summary = await reconcileAcceptedProposals({
      space: SPACE,
      limit: 20,
    });
    expect(summary.scanned).toBeGreaterThanOrEqual(deletedCount + validCount);
    expect(summary.failed).toBeGreaterThanOrEqual(deletedCount);
    expect(summary.repaired).toBeGreaterThanOrEqual(validCount);

    const deletedClientContracts = await prisma.contract.findMany({
      where: { proposalId: { in: deletedProposalIds } },
    });
    expect(deletedClientContracts).toHaveLength(0);

    const validContracts = await prisma.contract.findMany({
      where: { proposalId: { in: validProposalIds } },
    });
    expect(validContracts).toHaveLength(5);
  });
});

describe("hotfix pós-#286 — existingLines (syncProposalInvoiceUnlocked) escopado por tenant/space", () => {
  it("Invoice SETUP em 'solar' com o MESMO proposalId de uma Proposal avulsa de 'marketing' nunca é contada como linha já existente: a SETUP correta é criada em 'marketing', a de 'solar' permanece intocada", async () => {
    const client = await createTestClient();
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });

    // Diferente do teste cross-space do #286 (Invoice sem `lineType`, que
    // não expunha este bug): aqui o `lineType` é "SETUP" de propósito —
    // exatamente o campo que `existingLines`/`hasSetup` comparam pra
    // decidir "já existe, não crio de novo".
    const solarClient = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        companyName: `Cliente solar (existingLines) ${randomUUID()}`,
        email: `solar-${randomUUID()}@example.com`,
      },
    });
    createdClientIds.push(solarClient.id);
    const solarInvoice = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        clientId: solarClient.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        lineType: "SETUP",
        description: "Fatura SETUP de outro espaço (existingLines)",
        amount: 500,
        dueDate: new Date(),
        status: "PENDING",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });

    await reconcileAcceptedProposals({ space: SPACE, limit: 50 });

    // A Invoice de "solar" nunca é tocada.
    const solarInvoiceAfter = await prisma.invoice.findUnique({
      where: { id: solarInvoice.id },
    });
    expect(solarInvoiceAfter).not.toBeNull();
    expect(solarInvoiceAfter?.space).toBe("solar");

    // A SETUP certa, em "marketing", foi criada — `existingLines` nunca
    // aceitou a de "solar" como prova de que a linha já existia.
    const marketingSetupInvoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id, space: SPACE, lineType: "SETUP" },
    });
    expect(marketingSetupInvoices).toHaveLength(1);

    // Exatamente 1 SETUP por espaço — nenhuma leitura cross-space duplicou
    // nem impediu a criação.
    const allSetupInvoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id, lineType: "SETUP" },
    });
    expect(allSetupInvoices).toHaveLength(2);
  });

  it("RECURRING_FEE em outro space não bloqueia syncInvoicesForSignedContract no space correto", async () => {
    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        shareToken: randomUUID(),
        title: `Proposta recorrente COMPLETED (existingLines) ${randomUUID()}`,
        items: [
          {
            kind: "service",
            refId: randomUUID(),
            name: "Serviço recorrente de teste",
            price: 1000,
            billingType: "RECURRING",
          } satisfies ProposalItem,
        ] as unknown as Prisma.InputJsonValue,
        total: 1000,
        status: "COMPLETED",
      },
    });
    createdProposalIds.push(proposal.id);

    const contract = await prisma.contract.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        proposalId: proposal.id,
        shareToken: randomUUID(),
        title: "Contrato assinado (existingLines)",
        duration: "YEARLY",
        startDate: new Date(),
        endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        totalValue: 1000,
        content: "contrato de teste",
        status: "SIGNED",
      },
    });

    const solarClient = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        companyName: `Cliente solar (RECURRING_FEE) ${randomUUID()}`,
        email: `solar-${randomUUID()}@example.com`,
      },
    });
    createdClientIds.push(solarClient.id);
    const solarInvoice = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        clientId: solarClient.id,
        proposalId: proposal.id,
        type: "RECEIVABLE",
        lineType: "RECURRING_FEE",
        description: "RECURRING_FEE de outro espaço (existingLines)",
        amount: 1000,
        dueDate: new Date(),
        status: "PENDING",
        shareToken: randomUUID(),
        isInitialCharge: true,
      },
    });

    const created = await syncInvoicesForSignedContract(
      proposal.id,
      contract.id,
      SPACE,
    );
    expect(created).toBeGreaterThanOrEqual(1);

    // `createInvoice` front-loga a série recorrente (múltiplas ocorrências
    // sob o mesmo `recurringGroupId`) — não é 1 linha lógica, então a
    // asserção certa é "pelo menos 1 criada em marketing" (a linha
    // RECURRING_FEE de "solar" nunca bloqueou a criação), não uma
    // contagem exata.
    const marketingRecurringFee = await prisma.invoice.findMany({
      where: {
        proposalId: proposal.id,
        space: SPACE,
        lineType: "RECURRING_FEE",
      },
    });
    expect(marketingRecurringFee.length).toBeGreaterThanOrEqual(1);

    const solarInvoiceAfter = await prisma.invoice.findUnique({
      where: { id: solarInvoice.id },
    });
    expect(solarInvoiceAfter).not.toBeNull();
    expect(solarInvoiceAfter?.space).toBe("solar");
  });
});

async function createTestContract(clientId: string, proposalId?: string) {
  const now = new Date();
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      proposalId: proposalId ?? null,
      title: `Contrato de teste (reconciliação Kickoff) ${randomUUID()}`,
      duration: "MONTHLY",
      startDate: now,
      endDate: now,
      content: "Conteúdo de teste.",
      status: "SIGNED",
      totalValue: 500,
    },
  });
  createdContractIds.push(contract.id);
  return contract;
}

describe("reconcileMissingKickoffTasks — PR11 (marcador kickoffRequired/kickoffVersion)", () => {
  it("contract.client_activated com marcador e Client ACTIVE, sem Task ainda: repara criando exatamente 1 Kickoff", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    const contract = await createTestContract(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    // `result.repaired`/`failed` agregam TODOS os candidatos de
    // tenant/space no escopo do scan — inclusive os de qualquer outra
    // suíte de integração rodando em paralelo contra o mesmo Postgres de
    // dev (ex.: `contratos/repository.sign.integration.test.ts` também
    // dispara `promoteClientOnContractSignature` de verdade pra
    // tenantId/space iguais). Asserir um valor EXATO nesses agregados é
    // frágil sob paralelismo — a prova decisiva é sempre o estado real
    // (a própria Task do Client sob teste), nunca o contador global.
    const result = await reconcileMissingKickoffTasks({
      space: SPACE,
      limit: 50,
    });
    expect(result.repaired).toBeGreaterThanOrEqual(1);

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].contractId).toBe(contract.id);
  });

  it("evento já reparado (Task com a mesma origem já existe): noop, nunca duplica", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    const contract = await createTestContract(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });
    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    // Decisivo: a origem estruturada (contractId) garante que o SEGUNDO
    // scan nunca cria uma 2ª Task pra esta origem, mesmo que o contador
    // global `repaired` inclua candidatos de outras suítes rodando em
    // paralelo (ver comentário acima).
    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(1);
  });

  it("evento SEM o marcador (legado, pré-PR11): nunca cria Kickoff retroativo", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    const contract = await createTestContract(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      // sem metadata — simula um evento gravado antes deste PR.
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(0);
  });

  it("deal.client_activated com proposalId no campo PRÓPRIO do evento (correção pós-#294, item 9 — nunca em metadata): repara usando a origem 'proposal', Task ganha o dealId do próprio evento", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    const deal = await createTestDeal(client.id);
    const proposal = await createAcceptedProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 500,
    });
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "deal.client_activated",
      message: "Cliente alterado de Lead para Ativo (negócio ganho).",
      dealId: deal.id,
      proposalId: proposal.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].proposalId).toBe(proposal.id);
    expect(tasks[0].dealId).toBe(deal.id);
  });

  it("deal.client_activated com marcador mas SEM metadata.proposalId (evento não reconstrutível): não repara", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    const deal = await createTestDeal(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "deal.client_activated",
      message: "Cliente alterado de Lead para Ativo (negócio ganho).",
      dealId: deal.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(0);
  });

  it("Client não está mais ACTIVE no momento do reparo (revertido/pausado): não cria Kickoff", async () => {
    const client = await createTestClient({ status: "PAUSED" });
    const contract = await createTestContract(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(0);
  });
});

describe("reconcileMissingKickoffTasks — correção pós-#294 (itens 7/10/11)", () => {
  it("item 7 — starvation: mais eventos já reparados do que o limit + 1 evento posterior genuinamente sem Kickoff → o posterior É encontrado e reparado na MESMA execução", async () => {
    const satisfiedClientIds: string[] = [];
    const satisfiedContractIds: string[] = [];
    // 22 eventos marcados cujo Client JÁ tem o Kickoff — atravessa mais de
    // 1 página de scan (RECONCILIATION_PAGE_SIZE=20).
    for (let i = 0; i < 22; i++) {
      const client = await createTestClient({ status: "ACTIVE" });
      satisfiedClientIds.push(client.id);
      const contract = await createTestContract(client.id);
      satisfiedContractIds.push(contract.id);
      await prisma.task.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          title: `Agendar Kickoff — ${client.companyName}`,
          type: "MEETING",
          priority: "MEDIUM",
          status: "BACKLOG",
          clientId: client.id,
          contractId: contract.id,
        },
      });
      await logCommercialEvent({
        tenantId: TENANT_ID,
        space: SPACE,
        type: "contract.client_activated",
        message: "Cliente alterado para Ativo (contrato assinado).",
        contractId: contract.id,
        metadata: { kickoffRequired: true, kickoffVersion: 1 },
      });
    }

    // O 23º evento, criado por ÚLTIMO (keyset por createdAt ASC — entra
    // numa página posterior às 22 já satisfeitas), genuinamente sem Kickoff.
    const neededClient = await createTestClient({ status: "ACTIVE" });
    const neededContract = await createTestContract(neededClient.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: neededContract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    // limit BEM menor que os 22 já satisfeitos — antes da correção, os 22
    // consumiam o budget inteiro (contados como "repairable" no scan) e o
    // 23º nunca era alcançado nesta execução.
    const result = await reconcileMissingKickoffTasks({
      space: SPACE,
      limit: 5,
    });
    expect(result.scanned).toBeGreaterThanOrEqual(23);

    const neededTasks = await prisma.task.findMany({
      where: { clientId: neededClient.id, type: "MEETING", deletedAt: null },
    });
    expect(neededTasks).toHaveLength(1);
    expect(neededTasks[0].contractId).toBe(neededContract.id);

    // As 22 já satisfeitas continuam com exatamente 1 Task cada (nunca
    // duplicadas por essa execução).
    const satisfiedTasks = await prisma.task.findMany({
      where: {
        clientId: { in: satisfiedClientIds },
        type: "MEETING",
        deletedAt: null,
      },
    });
    expect(satisfiedTasks).toHaveLength(22);
  });

  it("item 10 — multi-tenant: reconciler recebendo tenantId explícito de outro tenant cria o Kickoff NESSE tenant, nunca em leadforge", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: "tenant-B",
        space: SPACE,
        companyName: `Cliente tenant-B ${randomUUID()}`,
        status: "ACTIVE",
      },
    });
    const contract = await prisma.contract.create({
      data: {
        tenantId: "tenant-B",
        space: SPACE,
        clientId: client.id,
        title: `Contrato tenant-B ${randomUUID()}`,
        duration: "MONTHLY",
        startDate: new Date(),
        endDate: new Date(),
        content: "Conteúdo de teste.",
        status: "SIGNED",
        totalValue: 500,
      },
    });
    await logCommercialEvent({
      tenantId: "tenant-B",
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    await reconcileMissingKickoffTasks({
      tenantId: "tenant-B",
      space: SPACE,
      limit: 50,
    });

    const tenantBTasks = await prisma.task.findMany({
      where: { clientId: client.id, tenantId: "tenant-B", type: "MEETING" },
    });
    expect(tenantBTasks).toHaveLength(1);
    const leadforgeTasks = await prisma.task.findMany({
      where: { clientId: client.id, tenantId: TENANT_ID, type: "MEETING" },
    });
    expect(leadforgeTasks).toHaveLength(0);

    await prisma.commercialFlowEvent.deleteMany({
      where: { contractId: contract.id },
    });
    await prisma.task.deleteMany({ where: { clientId: client.id } });
    await prisma.contract.deleteMany({ where: { id: contract.id } });
    await prisma.client.deleteMany({ where: { id: client.id } });
  });

  it("item 11 — Contract SEM proposalId nunca pega o Deal de uma Proposal arbitrária do mesmo tenant/space: Kickoff fica client-only", async () => {
    const client = await createTestClient({ status: "ACTIVE" });
    // Contract SEM proposalId (origem "contract", proposalId null).
    const contract = await createTestContract(client.id);
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space: SPACE,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    // "Isca": uma Proposal TOTALMENTE não relacionada, no MESMO tenant/space,
    // com um Deal real — o bug antigo (`id: origin.proposalId ?? undefined`)
    // deixava o Prisma casar QUALQUER Proposal quando o filtro de id "some".
    const baitDeal = await createTestDeal(client.id);
    const baitProposal = await createAcceptedProposal({
      clientId: client.id,
      dealId: baitDeal.id,
      billingType: "ONE_TIME",
      price: 999,
    });

    await reconcileMissingKickoffTasks({ space: SPACE, limit: 50 });

    const tasks = await prisma.task.findMany({
      where: { clientId: client.id, type: "MEETING", deletedAt: null },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].contractId).toBe(contract.id);
    // Decisivo: NUNCA herda o dealId da Proposal isca.
    expect(tasks[0].dealId).toBeNull();
    expect(tasks[0].proposalId).toBeNull();

    void baitProposal;
  });
});
