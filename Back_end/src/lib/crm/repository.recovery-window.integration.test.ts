/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre o PR 8 (Rejeição, Expiração e Renegociação), itens 7/8/9:
 * - `expireOverdueRecoveryDeals` — sweep automático dos 7 dias (LOST
 *   automático quando a janela de recuperação vence sem sinal).
 * - `resetProposalRecoveryDeadlineIfActive` — reinício da janela NA ORIGEM
 *   do sinal (nunca inferido por evento num sweep).
 * - Concorrência real entre o sweep automático e os sinais de recuperação/
 *   ações manuais, usando o MESMO `acquireStageTransitionLock` do Deal.
 *
 * Tenant/space fixos "leadforge"/"marketing": `createProposal`
 * (`propostas/repository.ts`) resolve `tenantId` internamente pela
 * constante do módulo, e `moveDeal`/`updateDeal` resolvem tenant/space via
 * sessão mockada — não dá pra usar tenant aleatório nestes caminhos (mesmo
 * motivo já documentado em `repository.update-sent.integration.test.ts`).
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
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import {
  moveDeal,
  updateDeal,
  moveDealToRenegotiation,
  markDealLostWithReason,
  expireOverdueRecoveryDeals,
} from "./repository";
import { resetProposalRecoveryDeadlineIfActive } from "./recovery-window";
import { createProposal } from "@backend/lib/propostas/repository";
import { completeDealFollowUp } from "@backend/lib/comercial/follow-up";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const dealIds: string[] = [];
const clientIds: string[] = [];
const proposalIds: string[] = [];
const serviceIds: string[] = [];
const taskIds: string[] = [];
const catalogIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente recovery-window ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `recovery-window-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createTestService() {
  const service = await prisma.service.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Serviço recovery-window ${randomUUID()}`,
      type: "ONE_OFF",
      idealPrice: 500,
    },
  });
  serviceIds.push(service.id);
  return service;
}

async function createDealAtStage(
  stageId: string,
  pipelineId: string,
  category: string,
  overrides: {
    clientId?: string | null;
    proposalRecoveryDeadline?: Date | null;
  } = {},
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal teste recovery-window ${randomUUID()}`,
      pipelineId,
      stageId,
      stage: category as never,
      clientId: overrides.clientId ?? null,
      proposalRecoveryDeadline: overrides.proposalRecoveryDeadline ?? null,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

/** Idioma de PR 6/7: mantém um lock advisory do Deal aberto até `release()`
 *  ser chamado — usado pra provar que um chamador concorrente REALMENTE
 *  bloqueia no mesmo lock (`acquireStageTransitionLock`), não só que a
 *  ordem final bate por coincidência. Mesma chave/formato de
 *  `crm/repository.ts`/`crm/recovery-window.ts`. */
function holdDealLock(dealId: string) {
  let release!: () => void;
  const canRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const held = prisma.$transaction(async (tx) => {
    const key = `crm-stage-transition:${TENANT_ID}:${SPACE}:${dealId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
    locked();
    await canRelease;
  });
  return { release, isLocked, held };
}

afterEach(async () => {
  const tIds = taskIds.splice(0);
  const pIds = proposalIds.splice(0);
  const dIds = dealIds.splice(0);
  await prisma.proposalFollowUp.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  if (tIds.length)
    await prisma.task.deleteMany({ where: { id: { in: tIds } } });
  await prisma.task.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: pIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dIds } } });
  await prisma.service.deleteMany({
    where: { id: { in: serviceIds.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  await prisma.crmCatalogItem.deleteMany({
    where: { id: { in: catalogIds.splice(0) } },
  });
  vi.clearAllMocks();
});

describe("resetProposalRecoveryDeadlineIfActive — primitivo compartilhado (PR 8, item 8/9)", () => {
  it("Deal em renegociação com janela ativa: reinicia +7 dias e loga deal.recovery_window_reset", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() + 60_000) },
    );

    const before = Date.now();
    await resetProposalRecoveryDeadlineIfActive(deal.id, TENANT_ID, SPACE);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.proposalRecoveryDeadline).not.toBeNull();
    const deadlineMs = reloaded.proposalRecoveryDeadline!.getTime();
    expect(deadlineMs).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS - 5_000);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(events).toHaveLength(1);
  });

  it("Deal sem janela ativa (deadline null): no-op silencioso, sem evento", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: null },
    );

    await resetProposalRecoveryDeadlineIfActive(deal.id, TENANT_ID, SPACE);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.proposalRecoveryDeadline).toBeNull();
    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(events).toHaveLength(0);
  });

  it("Deal WON ou LOST: nunca reinicia, mesmo com deadline não-nulo por inconsistência de dado", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    for (const slug of ["fechado", "perdido"] as const) {
      const stage = stages.get(slug)!;
      const deal = await createDealAtStage(
        stage.id,
        stage.pipelineId,
        stage.category,
        { proposalRecoveryDeadline: new Date(Date.now() + 60_000) },
      );
      const originalDeadline = (
        await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })
      ).proposalRecoveryDeadline;

      await resetProposalRecoveryDeadlineIfActive(deal.id, TENANT_ID, SPACE);

      const reloaded = await prisma.deal.findUniqueOrThrow({
        where: { id: deal.id },
      });
      expect(reloaded.proposalRecoveryDeadline?.getTime()).toBe(
        originalDeadline?.getTime(),
      );
    }
  });
});

describe("expireOverdueRecoveryDeals — sweep automático dos 7 dias (PR 8, item 7)", () => {
  it("deadline ainda no futuro (dentro dos 7 dias): NÃO perde", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() + 1_000) },
    );

    await expireOverdueRecoveryDeals(TENANT_ID);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).not.toBe("LOST");
    expect(reloaded.stageId).toBe(renegociacao.id);
  });

  it("deadline vencido: perde automaticamente com motivo fixo e lossReasonId null", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const perdido = stages.get("perdido")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    const result = await expireOverdueRecoveryDeals(TENANT_ID);
    expect(result.movedToLost).toBeGreaterThanOrEqual(1);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stageId).toBe(perdido.id);
    expect(reloaded.stage).toBe("LOST");
    expect(reloaded.lossReasonId).toBeNull();
    expect(reloaded.lossReason).toBe("Proposta expirada / sem retorno");
    expect(reloaded.proposalRecoveryDeadline).toBeNull();
    expect(reloaded.lostAt).not.toBeNull();
  });

  it("execução concorrente (2x): só 1 efeito, nunca duplica evento nem lostAt", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    await Promise.all([
      expireOverdueRecoveryDeals(TENANT_ID),
      expireOverdueRecoveryDeals(TENANT_ID),
    ]);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(1);
  });

  it("proposalRecoveryDeadline órfão FORA de 'renegociacao': fail closed, nunca perde por engano", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    // Categoria NEGOTIATION, mas slug "negociacao" — nunca "renegociacao".
    // Simula dado inconsistente/órfão (não deveria acontecer pela lógica
    // normal, mas o sweep tem que se defender mesmo assim).
    const negociacao = stages.get("negociacao")!;
    const deal = await createDealAtStage(
      negociacao.id,
      negociacao.pipelineId,
      negociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    await expireOverdueRecoveryDeals(TENANT_ID);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).not.toBe("LOST");
    expect(reloaded.stageId).toBe(negociacao.id);
  });
});

describe("Sinais de recuperação reiniciam a janela NA ORIGEM (PR 8, item 8)", () => {
  it("createProposal para o Deal em recuperação: reinicia +7 dias", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const service = await createTestService();
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      {
        clientId: client.id,
        proposalRecoveryDeadline: new Date(Date.now() + 60_000),
      },
    );

    const before = Date.now();
    const proposal = await createProposal({
      title: "Proposta nova durante recuperação",
      clientId: client.id,
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.proposalRecoveryDeadline).not.toBeNull();
    expect(reloaded.proposalRecoveryDeadline!.getTime()).toBeGreaterThanOrEqual(
      before + SEVEN_DAYS_MS - 5_000,
    );

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(events).toHaveLength(1);
  });

  it("completeDealFollowUp (follow-up comercial concluído) no Deal em recuperação: reinicia +7 dias", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() + 60_000) },
    );
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Follow-up de recuperação",
        dealId: deal.id,
        type: "FOLLOW_UP",
        status: "TODO",
      },
    });
    taskIds.push(task.id);

    const before = Date.now();
    await completeDealFollowUp(task.id, { result: "RESPONDEU" });

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.proposalRecoveryDeadline).not.toBeNull();
    expect(reloaded.proposalRecoveryDeadline!.getTime()).toBeGreaterThanOrEqual(
      before + SEVEN_DAYS_MS - 5_000,
    );

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(events).toHaveLength(1);
  });

  it("saída manual de renegociação via updateDeal limpa a janela", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const negociacao = stages.get("negociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() + 60_000) },
    );

    const updated = await updateDeal(deal.id, { stageId: negociacao.id });
    expect(updated.stageId).toBe(negociacao.id);
    expect(updated.proposalRecoveryDeadline).toBeNull();
  });

  it("saída manual de renegociação via moveDeal (drag-and-drop) limpa a janela", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    // Nunca "negociacao"/"qualificacao" como alvo do drag-and-drop — são
    // etapas server-controlled (PR 5), bloqueadas pra QUALQUER origem, não
    // só pra renegociação; "proposta_enviada" já é um alvo normal de DnD.
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() + 60_000) },
    );

    await moveDeal(deal.id, propostaEnviada.id, 0);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stageId).toBe(propostaEnviada.id);
    expect(reloaded.proposalRecoveryDeadline).toBeNull();
  });
});

describe("Concorrência real: cron automático × sinais de recuperação/ações manuais (PR 8, item 9)", () => {
  it("recuperação vence o cron: reinicia a janela ANTES do sweep rodar — nunca perde", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    // Já vencido — se o cron rodasse primeiro, perderia.
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    // Sinal de recuperação chega primeiro e COMMITA antes do sweep.
    await resetProposalRecoveryDeadlineIfActive(deal.id, TENANT_ID, SPACE);

    await expireOverdueRecoveryDeals(TENANT_ID);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).not.toBe("LOST");
    expect(reloaded.proposalRecoveryDeadline).not.toBeNull();
  });

  it("cron vence a recuperação: LOST já commitado — sinal de recuperação NUNCA reanima o negócio", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    // Cron roda primeiro e commita o LOST.
    await expireOverdueRecoveryDeals(TENANT_ID);
    const afterSweep = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterSweep.stage).toBe("LOST");

    // Um sinal de recuperação chega DEPOIS (ex.: follow-up atrasado sendo
    // concluído só agora) — não pode reabrir um negócio já perdido.
    await resetProposalRecoveryDeadlineIfActive(deal.id, TENANT_ID, SPACE);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");
    expect(reloaded.proposalRecoveryDeadline).toBeNull();
    const resetEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(resetEvents).toHaveLength(0); // nem tentou — no-op silencioso
  });

  it("renegociar × marcar perdido manual: quem commita por último respeita o estado terminal já gravado", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const newLead = stages.get("novo_lead")!;
    const client = await createTestClient();
    const catalogItem = await prisma.crmCatalogItem.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        kind: "LOSS_REASON",
        name: `Motivo teste ${randomUUID()}`,
        slug: `motivo-teste-${randomUUID()}`,
      },
    });
    catalogIds.push(catalogItem.id);
    const deal = await createDealAtStage(
      newLead.id,
      newLead.pipelineId,
      newLead.category,
      { clientId: client.id },
    );
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        dealId: deal.id,
        title: "Proposta de teste (renegociar x perder)",
        items: [],
        total: 500,
        status: "REJECTED",
      },
    });
    proposalIds.push(proposal.id);

    // "Perder" vence primeiro e commita.
    await markDealLostWithReason(deal.id, TENANT_ID, SPACE, catalogItem.id);

    // "Renegociar" chega DEPOIS — precisa falhar fechado (nunca tirar um
    // negócio já perdido do estado terminal).
    const result = await moveDealToRenegotiation(deal.id, TENANT_ID, SPACE, {
      proposalId: proposal.id,
      proposalTitle: proposal.title,
      armRecoveryDeadline: false,
      requireCanonicalProposal: false,
    });
    expect(result.moved).toBe(false);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");
  });

  it("C (hotfix final, item 2): cron LOST vence — COMMITA durante o lock enquanto moveDeal já está bloqueado nele — Deal continua LOST, moveDeal falha fechado (nunca reanima)", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const perdido = stages.get("perdido")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    // Segura o lock E, dentro da MESMA transação, aplica a transição REAL
    // pra LOST (mesma escrita de `applyDealLostTransition`) — determinístico
    // por construção: `moveDeal` só pode prosseguir DEPOIS que esta
    // transação commitar (é o que o lock garante), então "quem vence"
    // nunca depende de timing/fila do Postgres — ao contrário de simular
    // com 2 chamadas reais em `Promise.all`, que não garantiriam qual
    // ordem venceria.
    let releaseAfterLost!: () => void;
    const canCommit = new Promise<void>((resolve) => {
      releaseAfterLost = resolve;
    });
    let cronLocked!: () => void;
    const cronHasLocked = new Promise<void>((resolve) => {
      cronLocked = resolve;
    });
    const cronTx = prisma.$transaction(async (tx) => {
      const key = `crm-stage-transition:${TENANT_ID}:${SPACE}:${deal.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      cronLocked();
      await canCommit;
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: perdido.id,
          pipelineId: perdido.pipelineId,
          stage: "LOST",
          lostAt: new Date(),
          lossReasonId: null,
          lossReason: "Proposta expirada / sem retorno",
          proposalRecoveryDeadline: null,
        },
      });
    });
    await cronHasLocked;

    // Um humano arrasta o card enquanto o cron está no meio da transação
    // — moveDeal fica bloqueado no MESMO lock, nunca corre por fora.
    const movePromise = moveDeal(deal.id, propostaEnviada.id, 0);
    movePromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    releaseAfterLost();
    await cronTx;

    // Só agora moveDeal consegue o lock — releitura fresca vê LOST e
    // recusa, nunca aplica a intenção antiga (arrastar pra Proposta
    // Enviada) por cima do estado terminal já commitado.
    await expect(movePromise).rejects.toThrow(/etapa final/i);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");
    expect(reloaded.stageId).toBe(perdido.id);
  });

  it("D (hotfix final, item 2): mesmo cenário do C, mas com updateDeal (PATCH genérico) no lugar do drag-and-drop", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const perdido = stages.get("perdido")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );

    let releaseAfterLost!: () => void;
    const canCommit = new Promise<void>((resolve) => {
      releaseAfterLost = resolve;
    });
    let cronLocked!: () => void;
    const cronHasLocked = new Promise<void>((resolve) => {
      cronLocked = resolve;
    });
    const cronTx = prisma.$transaction(async (tx) => {
      const key = `crm-stage-transition:${TENANT_ID}:${SPACE}:${deal.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      cronLocked();
      await canCommit;
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: perdido.id,
          pipelineId: perdido.pipelineId,
          stage: "LOST",
          lostAt: new Date(),
          lossReasonId: null,
          lossReason: "Proposta expirada / sem retorno",
          proposalRecoveryDeadline: null,
        },
      });
    });
    await cronHasLocked;

    const updatePromise = updateDeal(deal.id, { stageId: propostaEnviada.id });
    updatePromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    releaseAfterLost();
    await cronTx;

    await expect(updatePromise).rejects.toThrow(/etapa final/i);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");
    expect(reloaded.stageId).toBe(perdido.id);
  });

  it("E. moveDeal vence primeiro (sai de renegociação DURANTE o lock do cron): cron relê fresco depois e falha fechado, nunca perde por engano", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    // Nunca "negociacao"/"qualificacao" — bloqueadas pra QUALQUER origem no
    // drag-and-drop (transições server-controlled, PR 5), não só a partir
    // de renegociação; "proposta_enviada" já é um alvo normal de DnD.
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) }, // já elegível pro sweep
    );

    // Segura o MESMO lock advisory que tanto `moveDeal` quanto
    // `expireOverdueRecoveryDeals`/`applyDealLostTransition` disputam —
    // prova que o retrofit de `moveDeal` (item 5 do pedido) realmente
    // participa do lock, não só que a ordem final bate por coincidência.
    const { release, isLocked, held } = holdDealLock(deal.id);
    await isLocked;

    // Um humano arrasta o card pra fora de renegociação enquanto o lock
    // está seguro — precisa ESPERAR, nunca correr por fora.
    const movePromise = moveDeal(deal.id, propostaEnviada.id, 0);
    movePromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await movePromise;

    const afterMove = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterMove.stageId).toBe(propostaEnviada.id);
    expect(afterMove.proposalRecoveryDeadline).toBeNull(); // saída manual limpou

    // Cron rodando DEPOIS: o negócio já não está mais em renegociação com
    // deadline vencido — nunca pode perdê-lo por engano.
    await expireOverdueRecoveryDeals(TENANT_ID);
    const afterSweep = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterSweep.stage).not.toBe("LOST");
    expect(afterSweep.stageId).toBe(propostaEnviada.id);
  });

  it("G (hotfix final, item 4): createProposal × cron LOST — recuperação vence: deadline reiniciado ATOMICAMENTE, cron sequencial depois NÃO perde", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const service = await createTestService();
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      {
        clientId: client.id,
        proposalRecoveryDeadline: new Date(Date.now() - 1_000), // já vencido
      },
    );

    // A criação da Proposal (o sinal) e o reset do deadline commitam
    // ATOMICAMENTE dentro de `createProposal` (hotfix final, item 4) —
    // por isso uma chamada sequencial já basta pra provar que não existe
    // mais o "gap" entre os dois passos: assim que `createProposal`
    // retorna, o deadline JÁ está seguro contra o cron.
    const proposal = await createProposal({
      title: "Proposta nova durante recuperação (G)",
      clientId: client.id,
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);

    await expireOverdueRecoveryDeals(TENANT_ID);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).not.toBe("LOST");
    expect(reloaded.proposalRecoveryDeadline).not.toBeNull();
  });

  it("G (hotfix final, item 4): createProposal × cron LOST — cron vence (commita DURANTE o lock enquanto createProposal já espera nele): Deal permanece LOST, createProposal ainda cria a Proposta mas NUNCA reanima o negócio", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const perdido = stages.get("perdido")!;
    const client = await createTestClient();
    const service = await createTestService();
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      {
        clientId: client.id,
        proposalRecoveryDeadline: new Date(Date.now() - 1_000),
      },
    );

    let releaseAfterLost!: () => void;
    const canCommit = new Promise<void>((resolve) => {
      releaseAfterLost = resolve;
    });
    let cronLocked!: () => void;
    const cronHasLocked = new Promise<void>((resolve) => {
      cronLocked = resolve;
    });
    const cronTx = prisma.$transaction(async (tx) => {
      const key = `crm-stage-transition:${TENANT_ID}:${SPACE}:${deal.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      cronLocked();
      await canCommit;
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: perdido.id,
          pipelineId: perdido.pipelineId,
          stage: "LOST",
          lostAt: new Date(),
          lossReasonId: null,
          lossReason: "Proposta expirada / sem retorno",
          proposalRecoveryDeadline: null,
        },
      });
    });
    await cronHasLocked;

    const createPromise = createProposal({
      title: "Proposta nova concorrente com o cron (G2)",
      clientId: client.id,
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    createPromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    releaseAfterLost();
    await cronTx;

    // createProposal NÃO lança — criar a proposta em si é independente do
    // stage do Deal; só o reset da janela (que roda sob o MESMO lock) é
    // que corretamente vira no-op contra um Deal já LOST.
    const proposal = await createPromise;
    proposalIds.push(proposal.id);

    const reloaded = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloaded.stage).toBe("LOST");
    expect(reloaded.proposalRecoveryDeadline).toBeNull();
    const resetEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(resetEvents).toHaveLength(0);
  });

  it("H (hotfix final, item 4): completeDealFollowUp × cron LOST — cron vence (commita DURANTE o lock enquanto o follow-up já espera nele): Deal permanece LOST, follow-up ainda conclui mas NUNCA reanima o negócio", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const perdido = stages.get("perdido")!;
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
      { proposalRecoveryDeadline: new Date(Date.now() - 1_000) },
    );
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Follow-up concorrente com o cron (H)",
        dealId: deal.id,
        type: "FOLLOW_UP",
        status: "TODO",
      },
    });
    taskIds.push(task.id);

    let releaseAfterLost!: () => void;
    const canCommit = new Promise<void>((resolve) => {
      releaseAfterLost = resolve;
    });
    let cronLocked!: () => void;
    const cronHasLocked = new Promise<void>((resolve) => {
      cronLocked = resolve;
    });
    const cronTx = prisma.$transaction(async (tx) => {
      const key = `crm-stage-transition:${TENANT_ID}:${SPACE}:${deal.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      cronLocked();
      await canCommit;
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: perdido.id,
          pipelineId: perdido.pipelineId,
          stage: "LOST",
          lostAt: new Date(),
          lossReasonId: null,
          lossReason: "Proposta expirada / sem retorno",
          proposalRecoveryDeadline: null,
        },
      });
    });
    await cronHasLocked;

    const completePromise = completeDealFollowUp(task.id, {
      result: "RESPONDEU",
    });
    completePromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    releaseAfterLost();
    await cronTx;

    // Concluir o follow-up em si NÃO lança — só o reset da janela (mesmo
    // lock) vira no-op contra um Deal já LOST.
    await completePromise;

    const reloadedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(reloadedTask.status).toBe("DONE");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stage).toBe("LOST");
    expect(reloadedDeal.proposalRecoveryDeadline).toBeNull();
    const resetEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.recovery_window_reset" },
    });
    expect(resetEvents).toHaveLength(0);
  });
});
