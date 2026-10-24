/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre o PR 8 (item 6): "Perdido" só pode ser gravado pela ação dedicada
 * `markDealLostWithReason` — exige `lossReasonId` válido, ativo, do
 * catálogo do MESMO tenant/espaço. `updateDeal` (PATCH genérico) e
 * `moveDeal` (drag-and-drop) bloqueiam qualquer entrada NOVA em LOST
 * (`entersLost`), espelhando o guard já existente pra WON (Fase 9-PR2,
 * `repository.won-guard.integration.test.ts`).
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

import { prisma } from "@backend/lib/prisma";
import { createPipeline, deleteStage } from "./pipelines/repository";
import {
  createDeal,
  updateDeal,
  moveDeal,
  markDealLostWithReason,
} from "./repository";
import { createProposalFollowUps } from "@backend/lib/comercial/follow-up";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdPipelineIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdCatalogIds: string[] = [];
const createdProposalIds: string[] = [];

async function createTestPipeline() {
  // isDefault: false de propósito — mesmo motivo do won-guard: não mexe no
  // pipeline padrão real do tenant/espaço, compartilhado por outros
  // arquivos de teste rodando em paralelo.
  const pipeline = await createPipeline(TENANT_ID, SPACE, {
    name: `Pipeline de teste (lost-manual) ${randomUUID()}`,
    isDefault: false,
  });
  createdPipelineIds.push(pipeline.id);
  const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
  return {
    pipeline,
    newLead: stages.get("novo_lead")!,
    propostaEnviada: stages.get("proposta_enviada")!,
    renegociacao: stages.get("renegociacao")!,
    perdido: stages.get("perdido")!,
  };
}

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste lost-manual ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createLossReason(
  space: string = SPACE,
  overrides: { active?: boolean; kind?: "LOSS_REASON" | "TAG" } = {},
) {
  const item = await prisma.crmCatalogItem.create({
    data: {
      tenantId: TENANT_ID,
      space,
      kind: overrides.kind ?? "LOSS_REASON",
      name: `Motivo de teste ${randomUUID()}`,
      slug: `motivo-teste-${randomUUID()}`,
      active: overrides.active ?? true,
    },
  });
  createdCatalogIds.push(item.id);
  return item;
}

afterEach(async () => {
  const proposalIds = createdProposalIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  await prisma.proposalFollowUp.deleteMany({
    where: {
      OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
    },
  });
  await prisma.task.deleteMany({
    where: {
      OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
    },
  });
  if (proposalIds.length || dealIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: {
        OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
      },
    });
  }
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  const pipelineIds = createdPipelineIds.splice(0);
  if (pipelineIds.length) {
    await prisma.pipeline.deleteMany({ where: { id: { in: pipelineIds } } });
  }
  await prisma.crmCatalogItem.deleteMany({
    where: { id: { in: createdCatalogIds.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: createdClientIds.splice(0) } },
  });
  vi.restoreAllMocks();
});

describe("markDealLostWithReason — única forma de gravar LOST (PR 8, item 6)", () => {
  it("motivo válido: grava lostAt/lossReasonId/lossReason, zera recovery deadline, cancela follow-ups e loga o evento", async () => {
    const { renegociacao, perdido } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();

    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: renegociacao.pipelineId,
      stageId: renegociacao.id,
    });
    createdDealIds.push(deal.id);
    // Simula ter chegado aqui por expiração automática — a janela precisa
    // ser encerrada quando o negócio é marcado como perdido manualmente.
    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        proposalRecoveryDeadline: new Date(
          Date.now() + 3 * 24 * 60 * 60 * 1000,
        ),
      },
    });

    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        dealId: deal.id,
        title: "Proposta de teste (lost-manual)",
        items: [],
        total: 500,
        status: "SENT",
      },
    });
    createdProposalIds.push(proposal.id);
    await createProposalFollowUps(proposal.id);

    const updated = await markDealLostWithReason(
      deal.id,
      TENANT_ID,
      SPACE,
      reason.id,
    );

    expect(updated.stage).toBe("LOST");
    expect(updated.stageId).toBe(perdido.id);
    expect(updated.lossReasonId).toBe(reason.id);
    expect(updated.lossReasonName ?? updated.lossReason).toBe(reason.name);
    expect(updated.proposalRecoveryDeadline).toBeNull();

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.lostAt).not.toBeNull();

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.every((f) => f.status === "CANCELLED")).toBe(true);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events.some((e) => e.message.includes("Perdido"))).toBe(true);
  });

  it("rejeita lossReasonId inexistente", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, randomUUID()),
    ).rejects.toThrow(/motivo de perda inválido/i);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("LOST");
  });

  it("rejeita lossReasonId de OUTRO espaço (mesmo tenant)", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    const reasonOtherSpace = await createLossReason("solar");

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, reasonOtherSpace.id),
    ).rejects.toThrow(/motivo de perda inválido/i);
  });

  it("cross-space: Deal de 'marketing' é invisível a uma chamada com space 'solar' (nunca perde o Deal errado)", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    // Motivo válido no espaço "solar" — pra isolar o que este teste cobre
    // (o Deal em si é invisível fora do seu space) do caso já coberto
    // acima (reason de outro space rejeitado pelo catálogo).
    const reasonInSolar = await createLossReason("solar");

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, "solar", reasonInSolar.id),
    ).rejects.toThrow(/não encontrado/i);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("LOST");
    expect(after.space).toBe(SPACE);
  });

  it("rejeita lossReasonId INATIVO", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    const inactiveReason = await createLossReason(SPACE, { active: false });

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, inactiveReason.id),
    ).rejects.toThrow(/motivo de perda inválido/i);
  });

  it("rejeita item de catálogo de outro kind (ex.: TAG) mesmo com o id certo", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    const tag = await createLossReason(SPACE, { kind: "TAG" });

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, tag.id),
    ).rejects.toThrow(/motivo de perda inválido/i);
  });

  it("idempotente: Deal já LOST retorna o estado atual sem lançar", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    const first = await markDealLostWithReason(
      deal.id,
      TENANT_ID,
      SPACE,
      reason.id,
    );
    expect(first.stage).toBe("LOST");

    const second = await markDealLostWithReason(
      deal.id,
      TENANT_ID,
      SPACE,
      reason.id,
    );
    expect(second.stage).toBe("LOST");
    expect(second.id).toBe(deal.id);
  });

  it("Deal já GANHO (WON): rejeita marcar como perdido", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    // Ganha o negócio por escrita direta (não pelo financial gate — não é
    // isso que este teste cobre, só precisa que `stage` fique WON de
    // verdade pra exercitar o guard de `markDealLostWithReason`).
    const won = pipeline.stages.find((s) => s.category === "WON")!;
    await prisma.deal.update({
      where: { id: deal.id },
      data: { stageId: won.id, pipelineId: won.pipelineId, stage: "WON" },
    });

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, reason.id),
    ).rejects.toThrow(/já ganho/i);
  });

  it("pipeline sem a etapa 'perdido': falha fechado, nunca corrompe o Deal", async () => {
    const { pipeline, newLead, perdido } = await createTestPipeline();
    await deleteStage(TENANT_ID, SPACE, perdido.id);
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    void pipeline;

    await expect(
      markDealLostWithReason(deal.id, TENANT_ID, SPACE, reason.id),
    ).rejects.toThrow(/não foi possível marcar como perdido/i);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(newLead.id); // intocado
  });
});

describe("updateDeal — nunca ENTRA em LOST pelo CRUD genérico (PR 8, item 6)", () => {
  it("NEW_LEAD → LOST via `stage` → rejeita, sem side effects", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await expect(updateDeal(deal.id, { stage: "LOST" })).rejects.toThrow(
      /marcar como perdido.*informe o motivo/i,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("LOST");
    expect(after.stageId).toBe(newLead.id);
  });

  it("PROPOSAL_SENT → LOST via `stageId` → rejeita", async () => {
    const { propostaEnviada, perdido } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: propostaEnviada.pipelineId,
      stageId: propostaEnviada.id,
    });
    createdDealIds.push(deal.id);

    await expect(updateDeal(deal.id, { stageId: perdido.id })).rejects.toThrow(
      /marcar como perdido.*informe o motivo/i,
    );
  });

  it("Deal JÁ LOST (marcado pela ação dedicada) continua aceitando edição normal", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    await markDealLostWithReason(deal.id, TENANT_ID, SPACE, reason.id);

    const updated = await updateDeal(deal.id, {
      title: "Título atualizado depois do Perdido",
    });
    expect(updated.title).toBe("Título atualizado depois do Perdido");
    expect(updated.stage).toBe("LOST"); // não regride
  });

  it("F (hotfix final PR 8, item 3): DealForm reenvia o MESMO stageId atual junto com outros campos — edição continua permitida, nunca bloqueada por 'reanimação'", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    await markDealLostWithReason(deal.id, TENANT_ID, SPACE, reason.id);
    const lostDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });

    // Exatamente o formato que o DealForm manda de verdade: `stageId` (o
    // MESMO que o Deal já tem) junto com outro campo alterado — nunca uma
    // transição de etapa real.
    const updated = await updateDeal(deal.id, {
      title: "Título atualizado via DealForm",
      stageId: lostDeal.stageId!,
      pipelineId: lostDeal.pipelineId!,
    });
    expect(updated.title).toBe("Título atualizado via DealForm");
    expect(updated.stage).toBe("LOST");

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.lostAt?.getTime()).toBe(lostDeal.lostAt?.getTime()); // intocado
    expect(reloaded.lossReasonId).toBe(reason.id); // intocado
  });

  it("G (hotfix final PR 8, item 3): tentar REALMENTE sair de LOST (stageId diferente) continua bloqueado", async () => {
    const { newLead } = await createTestPipeline();
    const client = await createTestClient();
    const reason = await createLossReason();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);
    await markDealLostWithReason(deal.id, TENANT_ID, SPACE, reason.id);

    await expect(updateDeal(deal.id, { stageId: newLead.id })).rejects.toThrow(
      /etapa final/i,
    );

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST"); // nunca reanimado
  });
});

describe("moveDeal (drag-and-drop) — nunca ENTRA em LOST pelo Kanban (PR 8, item 6)", () => {
  it("arrastar de NEW_LEAD pra coluna Perdido → rejeita, card não se move", async () => {
    const { newLead, perdido } = await createTestPipeline();
    const client = await createTestClient();
    const deal = await createDeal({
      title: "Negócio de teste",
      clientId: client.id,
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    await expect(moveDeal(deal.id, perdido.id, 0)).rejects.toThrow(
      /marcar como perdido.*informe o motivo/i,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stage).not.toBe("LOST");
    expect(after.stageId).toBe(newLead.id); // nunca chegou a mover
  });
});
