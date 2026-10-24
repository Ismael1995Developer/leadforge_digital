/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre a revisão final do PR 2 (Client Activation/Conversion, #246): Ganho
 * só pode vir do financial gate (Invoice PAID →
 * advanceDealAfterInitialChargeSettled → markDealWon) — nunca do CRUD
 * comercial genérico. `createDeal`/`updateDeal`/`moveDeal` não tinham
 * nenhuma cobertura de teste antes desta revisão; arquivo novo.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.won-guard.integration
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
import { createPipeline } from "./pipelines/repository";
import {
  createDeal,
  updateDeal,
  moveDeal,
  advanceDealAfterInitialChargeSettled,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdPipelineIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdProposalIds: string[] = [];
const createdInvoiceIds: string[] = [];

async function createTestPipeline() {
  // isDefault: false de propósito — não mexe no pipeline padrão real do
  // tenant/space (compartilhado entre arquivos de teste rodando em paralelo).
  const pipeline = await createPipeline(TENANT_ID, SPACE, {
    name: `Pipeline de teste (won-guard) ${randomUUID()}`,
    isDefault: false,
  });
  createdPipelineIds.push(pipeline.id);
  const newLead = pipeline.stages.find((s) => s.category === "NEW_LEAD")!;
  const proposalSent = pipeline.stages.find(
    (s) => s.category === "PROPOSAL_SENT",
  )!;
  const won = pipeline.stages.find((s) => s.category === "WON")!;
  return { pipeline, newLead, proposalSent, won };
}

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste WON guard ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

/** Ganha o Deal pelo caminho LEGÍTIMO (financial gate), não pelo CRUD — usado
 *  só pra preparar o cenário "Deal já WON pode ser editado normalmente". */
async function winDealLegitimately(clientId: string, dealId: string) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      dealId,
      shareToken: randomUUID(),
      title: `Proposta de teste (won-guard) ${randomUUID()}`,
      items: [],
      total: 500,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      proposalId: proposal.id,
      type: "RECEIVABLE",
      description: "Fatura de teste (won-guard)",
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
}

afterEach(async () => {
  const invoiceIds = createdInvoiceIds.splice(0);
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  const proposalIds = createdProposalIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  if (proposalIds.length || dealIds.length) {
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
  const pipelineIds = createdPipelineIds.splice(0);
  if (pipelineIds.length) {
    await prisma.pipeline.deleteMany({ where: { id: { in: pipelineIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  vi.restoreAllMocks();
});

describe("createDeal — nunca nasce WON (Fase 9-PR2, revisão final)", () => {
  it("stage: 'WON' direto → rejeita", async () => {
    const { pipeline } = await createTestPipeline();
    const client = await createTestClient();

    await expect(
      createDeal({
        title: "Negócio de teste",
        clientId: client.id,
        pipelineId: pipeline.id,
        stage: "WON",
      }),
    ).rejects.toThrow(/não é possível criar/i);

    const count = await prisma.deal.count({
      where: { pipelineId: pipeline.id },
    });
    expect(count).toBe(0);
  });

  it("stageId de uma etapa categoria WON → rejeita (não só o atalho `stage`)", async () => {
    const { pipeline, won } = await createTestPipeline();
    const client = await createTestClient();

    await expect(
      createDeal({
        title: "Negócio de teste",
        clientId: client.id,
        pipelineId: pipeline.id,
        stageId: won.id,
      }),
    ).rejects.toThrow(/não é possível criar/i);
  });

  it("stage normal (NEW_LEAD) continua criando normalmente", async () => {
    const { pipeline } = await createTestPipeline();
    const client = await createTestClient();

    const deal = await createDeal({
      title: "Negócio de teste normal",
      clientId: client.id,
      pipelineId: pipeline.id,
      stage: "NEW_LEAD",
    });
    createdDealIds.push(deal.id);
    expect(deal.stage).toBe("NEW_LEAD");
  });
});

describe("updateDeal — nunca ENTRA em WON pelo CRUD genérico (Fase 9-PR2, revisão final)", () => {
  it("NEW_LEAD → WON via `stage` → rejeita, sem side effects", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await expect(updateDeal(deal.id, { stage: "WON" })).rejects.toThrow(
      /não é possível marcar/i,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("WON");
    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).toBe("LEAD"); // nunca ativado por este caminho
  });

  it("PROPOSAL_SENT → WON via `stageId` → rejeita", async () => {
    const { pipeline, proposalSent, won } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: proposalSent.id,
    });
    createdDealIds.push(deal.id);

    await expect(updateDeal(deal.id, { stageId: won.id })).rejects.toThrow(
      /não é possível marcar/i,
    );
  });

  it("Deal JÁ WON (ganho pelo financial gate) continua aceitando edição normal", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await winDealLegitimately(client.id, deal.id);
    const wonDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(wonDeal.stage).toBe("WON");

    // Edição normal (sem mudar de etapa) num Deal já Ganho — não bloqueada.
    const updated = await updateDeal(deal.id, {
      title: "Título atualizado depois do Ganho",
    });
    expect(updated.title).toBe("Título atualizado depois do Ganho");
    expect(updated.stage).toBe("WON");
  });

  it("F (hotfix final PR 8, item 3): DealForm reenvia o MESMO stageId atual junto com outros campos — edição continua permitida, nunca bloqueada por 'reanimação'", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await winDealLegitimately(client.id, deal.id);
    const wonDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(wonDeal.stage).toBe("WON");

    // Exatamente o formato que o DealForm manda de verdade: `stageId`
    // (o MESMO que o Deal já tem) junto com outros campos alterados —
    // nunca uma transição de etapa real, só o formulário reenviando o
    // valor atual do <select>.
    const updated = await updateDeal(deal.id, {
      title: "Título atualizado via DealForm",
      stageId: wonDeal.stageId!,
      pipelineId: wonDeal.pipelineId!,
    });
    expect(updated.title).toBe("Título atualizado via DealForm");
    expect(updated.stage).toBe("WON");

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.wonAt?.getTime()).toBe(wonDeal.wonAt?.getTime()); // intocado
  });

  it("G (hotfix final PR 8, item 3): tentar REALMENTE sair de WON (stageId diferente) continua bloqueado", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await winDealLegitimately(client.id, deal.id);

    await expect(updateDeal(deal.id, { stageId: newLead.id })).rejects.toThrow(
      /etapa final/i,
    );

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("WON"); // nunca reanimado
  });
});

describe("moveDeal (drag-and-drop) — nunca ENTRA em WON pelo Kanban (Fase 9-PR2, revisão final)", () => {
  it("arrastar de NEW_LEAD pra coluna WON → rejeita", async () => {
    const { pipeline, newLead, won } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await expect(moveDeal(deal.id, won.id, 0)).rejects.toThrow(
      /não é possível mover/i,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("WON");
    expect(after.stageId).toBe(newLead.id); // nunca chegou a mover
  });

  it("arrastar entre etapas normais (não-WON) continua funcionando", async () => {
    const { pipeline, newLead, proposalSent } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: pipeline.id,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await moveDeal(deal.id, proposalSent.id, 0);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(proposalSent.id);
  });
});
