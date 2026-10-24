/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre o PR 8 (Rejeição, Expiração e Renegociação):
 * - REJECTED continua nunca movendo o Deal sozinho (comportamento já
 *   existente — só confirmado aqui, sem mudança de código).
 * - `renegotiateRejectedProposal` — ação dedicada "Renegociar".
 * - `expireProposalById` — helper autoritativo compartilhado de expiração
 *   (página pública `markExpiredIfPastDue` e cron `runExpirationSweep`
 *   convergem nele; aqui testamos os dois pontos de entrada).
 *
 * Tenant/space fixos "leadforge"/"marketing" (não aleatórios por teste)
 * porque todo o módulo `propostas/repository.ts` resolve `tenantId`
 * internamente pela constante `TENANT_ID` — mesmo motivo documentado em
 * `repository.update-sent.integration.test.ts`.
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
import { createProposalFollowUps } from "@backend/lib/comercial/follow-up";
import {
  updateProposal,
  markExpiredIfPastDue,
  expireProposalById,
  renegotiateRejectedProposal,
  getProposal,
  getProposalByShareToken,
  EXPIRATION_EFFECTS_LEASE_MS,
  findAmbiguousExpirationEffectsCandidates,
} from "./repository";
import { runExpirationSweep } from "@backend/lib/comercial/expiracao";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const proposalIds: string[] = [];
const dealIds: string[] = [];
const clientIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente rejected-expired ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `rejected-expired-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createDealAtStage(
  stageId: string,
  pipelineId: string,
  category: string,
  extra: { proposalRecoveryDeadline?: Date | null } = {},
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal teste rejected-expired ${randomUUID()}`,
      pipelineId,
      stageId,
      stage: category as never,
      proposalRecoveryDeadline: extra.proposalRecoveryDeadline ?? null,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createTestProposal(params: {
  clientId: string;
  dealId?: string | null;
  isCurrent?: boolean;
  status?: "DRAFT" | "SENT" | "VIEWED" | "REJECTED";
  validUntil?: Date | null;
}) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      dealId: params.dealId ?? null,
      clientId: params.clientId,
      title: `Proposta teste rejected-expired ${randomUUID()}`,
      items: [],
      total: 1000,
      status: params.status ?? "SENT",
      isCurrent: params.isCurrent ?? true,
      validUntil: params.validUntil ?? null,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

afterEach(async () => {
  const pIds = proposalIds.splice(0);
  const dIds = dealIds.splice(0);
  await prisma.proposalFollowUp.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  await prisma.task.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { OR: [{ proposalId: { in: pIds } }, { dealId: { in: dIds } }] },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: pIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dIds } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  vi.clearAllMocks();
});

describe("REJECTED — nunca move o Deal sozinho (regressão)", () => {
  it("updateProposal({status:'REJECTED'}) cancela follow-ups e loga o evento, mas não toca o Deal", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
    });
    await createProposalFollowUps(proposal.id);

    await updateProposal(proposal.id, { status: "REJECTED" }, undefined, SPACE);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id); // intocado
    expect(reloadedDeal.stage).not.toBe("LOST");

    const cancelled = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(cancelled.every((f) => f.status === "CANCELLED")).toBe(true);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.rejected" },
    });
    expect(events).toHaveLength(1);
  });
});

describe("renegotiateRejectedProposal — ação dedicada 'Renegociar' (PR 8, item 2)", () => {
  it("move o Deal pra renegociação, cria 1 Task FOLLOW_UP e NÃO arma o prazo de recuperação", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "REJECTED",
    });

    const result = await renegotiateRejectedProposal(proposal.id);
    expect(result.moved).toBe(true);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    // Decisão humana deliberada, não expiração automática — item 2:
    // "proposalRecoveryDeadline permanece null".
    expect(reloadedDeal.proposalRecoveryDeadline).toBeNull();

    const tasks = await prisma.task.findMany({
      where: { dealId: deal.id, type: "FOLLOW_UP" },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].proposalId).toBe(proposal.id);
  });

  it("rejeita se a Proposal não está REJECTED", async () => {
    const client = await createTestClient();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
    });

    await expect(renegotiateRejectedProposal(proposal.id)).rejects.toThrow(
      /só é possível renegociar/i,
    );
  });

  it("rejeita se a Proposal não tem Deal vinculado", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: null,
      status: "REJECTED",
    });

    await expect(renegotiateRejectedProposal(proposal.id)).rejects.toThrow(
      /não está vinculada a um negócio/i,
    );
  });

  it("hotfix final (item 1): REJECTED mas isCurrent=false (alternativa antiga) — rejeita, servidor nunca confia só na UI", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    // A atual de verdade é OUTRA (SENT, isCurrent) — a REJECTED aqui é uma
    // alternativa antiga que nunca deveria poder ser "renegociada".
    await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    const oldRejected = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "REJECTED",
      isCurrent: false,
    });

    await expect(renegotiateRejectedProposal(oldRejected.id)).rejects.toThrow(
      /proposta atual deste negócio/i,
    );

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id); // intocado
  });

  it("hotfix final (item 1): inconsistência (2+ Proposals isCurrent pro mesmo Deal) — falha fechado mesmo se a alvo está isCurrent", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const propostaEnviada = pipeline.stages.find(
      (s) => s.slug === "proposta_enviada",
    )!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const rejected = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "REJECTED",
      isCurrent: true,
    });
    // Dado inconsistente de propósito: uma SEGUNDA Proposal também
    // isCurrent pro MESMO Deal — nunca deveria acontecer
    // (`setCurrentProposal` garante no máximo uma), mas o servidor
    // precisa se defender mesmo assim.
    await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });

    await expect(renegotiateRejectedProposal(rejected.id)).rejects.toThrow(
      /inconsistente/i,
    );
  });
});

describe("expireProposalById — helper autoritativo compartilhado (PR 8, item 3)", () => {
  it("Proposal canônica/atual expirando: move o Deal pra renegociação, arma +7 dias, cria 1 follow-up e cancela os antigos", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });
    await createProposalFollowUps(proposal.id);

    const before = Date.now();
    const expired = await expireProposalById(proposal.id, SPACE);
    expect(expired?.status).toBe("EXPIRED");

    const oldFollowUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(oldFollowUps.every((f) => f.status === "CANCELLED")).toBe(true);

    const expiredEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(expiredEvents).toHaveLength(1);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    expect(reloadedDeal.proposalRecoveryDeadline).not.toBeNull();
    const deadlineMs = reloadedDeal.proposalRecoveryDeadline!.getTime();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    expect(deadlineMs).toBeGreaterThanOrEqual(before + sevenDaysMs - 5_000);
    expect(deadlineMs).toBeLessThanOrEqual(Date.now() + sevenDaysMs + 5_000);

    const recoveryTasks = await prisma.task.findMany({
      where: { dealId: deal.id, type: "FOLLOW_UP", proposalId: proposal.id },
    });
    expect(recoveryTasks).toHaveLength(1);
  });

  it("Proposal ALTERNATIVA (não-canônica) expirando: expira normalmente, mas NUNCA move o Deal", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    // Canônica: flagada isCurrent, nunca expira neste teste.
    await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    // Alternativa: NÃO flagada — é ela que vence e expira.
    const alternativa = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: false,
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const expired = await expireProposalById(alternativa.id, SPACE);
    expect(expired?.status).toBe("EXPIRED");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id); // intocado
    expect(reloadedDeal.proposalRecoveryDeadline).toBeNull();
  });

  it("Ambiguidade (2+ candidatas sem vencedora inequívoca): expira, mas falha fechado no efeito sobre o Deal", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    // Nenhuma das duas flagada isCurrent — ambíguo por construção.
    await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: false,
    });
    const ambigua = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: false,
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const expired = await expireProposalById(ambigua.id, SPACE);
    expect(expired?.status).toBe("EXPIRED");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id); // fail closed
    expect(reloadedDeal.proposalRecoveryDeadline).toBeNull();
  });

  it("claim condicional: 2 chamadas concorrentes só produzem 1 efeito (idempotente)", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const [first, second] = await Promise.all([
      expireProposalById(proposal.id, SPACE),
      expireProposalById(proposal.id, SPACE),
    ]);
    expect(first?.status).toBe("EXPIRED");
    expect(second?.status).toBe("EXPIRED");

    const events = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(events).toHaveLength(1); // só quem venceu o claim rodou os efeitos
  });

  it("F (hotfix final, item 3): reparo tardio — Proposal já EXPIRED com efeitos pendentes (execução anterior travou no meio) é reprocessada, evento exatamente 1x", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await createProposalFollowUps(proposal.id);

    // Simula uma execução anterior que só conseguiu fazer o claim
    // (status → EXPIRED) e travou ANTES de cancelar follow-ups / mover o
    // Deal — `expirationEffectsAppliedAt` continua null, follow-ups
    // continuam PENDING. Nunca deveria ficar assim pra sempre.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });
    const stuckFollowUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(stuckFollowUps.every((f) => f.status === "PENDING")).toBe(true);

    const repaired = await expireProposalById(proposal.id, SPACE);
    expect(repaired?.status).toBe("EXPIRED");

    const followUpsAfter = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUpsAfter.every((f) => f.status === "CANCELLED")).toBe(true);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(events).toHaveLength(1);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    expect(reloadedDeal.proposalRecoveryDeadline).not.toBeNull();

    const reloadedProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloadedProposal.expirationEffectsAppliedAt).not.toBeNull();
    expect(reloadedProposal.expirationEffectsClaimedAt).toBeNull(); // lease liberada no sucesso

    // Reprocessar de novo (idempotente): já foi tudo aplicado, nada duplica.
    await expireProposalById(proposal.id, SPACE);
    const eventsAfterRerun = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(eventsAfterRerun).toHaveLength(1);
  });
});

describe("Página pública × cron convergem na MESMA regra (PR 8, item 3)", () => {
  it("markExpiredIfPastDue (página pública) produz o mesmo efeito no Deal que expireProposalById", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const panelProposal = await getProposal(proposal.id, SPACE);
    const updated = await markExpiredIfPastDue(panelProposal!);
    expect(updated.status).toBe("EXPIRED");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    expect(reloadedDeal.proposalRecoveryDeadline).not.toBeNull();
  });

  it("runExpirationSweep (cron) produz o mesmo efeito no Deal — e cancela follow-ups antigos (gap fechado por este PR)", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });
    await createProposalFollowUps(proposal.id);

    // Não asserta contagens agregadas nem `errors` vazio — `runExpirationSweep`
    // varre o tenant inteiro, então outros arquivos de teste de integração
    // rodando em paralelo contra o MESMO Postgres de dev podem ter suas
    // próprias propostas/negócios vencidos no exato momento desta chamada.
    // O que importa aqui é o efeito na proposta/negócio DESTE teste,
    // conferido abaixo por releitura direta.
    const result = await runExpirationSweep();
    expect(result.expiredProposals).toBeGreaterThanOrEqual(1);

    const reloadedProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloadedProposal.status).toBe("EXPIRED");

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.every((f) => f.status === "CANCELLED")).toBe(true);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    expect(reloadedDeal.proposalRecoveryDeadline).not.toBeNull();
  });

  it("hotfix final (item 3): runExpirationSweep também reprocessa EXPIRED com efeitos pendentes (nunca varre indefinidamente as já resolvidas)", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await createProposalFollowUps(proposal.id);
    // Simula reparo pendente: já EXPIRED, mas sem os efeitos terem rodado
    // (execução anterior travou no meio) — `validUntil` nem precisa estar
    // vencido, o candidato aqui é pego pelo braço `expirationEffectsAppliedAt:
    // null`, não pelo braço de `validUntil`.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });

    await runExpirationSweep();

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.every((f) => f.status === "CANCELLED")).toBe(true);
    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    const reloadedProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloadedProposal.expirationEffectsAppliedAt).not.toBeNull();

    // Rodar de novo: já processada (`expirationEffectsAppliedAt` setado)
    // — não deve mais aparecer como candidata, nem duplicar o evento.
    await runExpirationSweep();
    const events = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(events).toHaveLength(1);
  });
});

describe("expireProposalById — lease de claim dos efeitos (hotfix final PR 8, item 1)", () => {
  it("A. crash simulado: lease ainda válida bloqueia reprocessamento; depois de vencer, o próximo worker repara", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await createProposalFollowUps(proposal.id);

    // Simula um worker que reivindicou a lease e MORREU no meio (nunca
    // rodou os efeitos nem liberou a lease) — lease ainda DENTRO do prazo.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED", expirationEffectsClaimedAt: new Date() },
    });

    const duringLease = await expireProposalById(proposal.id, SPACE);
    expect(duringLease?.status).toBe("EXPIRED");
    const followUpsDuringLease = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    // Ninguém rodou os efeitos ainda — a lease de outro worker ainda vale.
    expect(followUpsDuringLease.every((f) => f.status === "PENDING")).toBe(
      true,
    );
    const stillClaimed = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(stillClaimed.expirationEffectsAppliedAt).toBeNull();
    expect(stillClaimed.expirationEffectsClaimedAt).not.toBeNull();

    // A lease do worker morto nunca seria liberada sozinha — simula ela
    // já vencida, pra um PRÓXIMO worker poder reivindicar de novo.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        expirationEffectsClaimedAt: new Date(
          Date.now() - EXPIRATION_EFFECTS_LEASE_MS - 5_000,
        ),
      },
    });

    const repaired = await expireProposalById(proposal.id, SPACE);
    expect(repaired?.status).toBe("EXPIRED");
    const followUpsAfter = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUpsAfter.every((f) => f.status === "CANCELLED")).toBe(true);
    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(renegociacao.id);
    const final = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(final.expirationEffectsAppliedAt).not.toBeNull();
    expect(final.expirationEffectsClaimedAt).toBeNull();
  });

  it("C. sucesso: appliedAt só é preenchido no fim, claimedAt sempre volta a null", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const before = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(before.expirationEffectsAppliedAt).toBeNull();
    expect(before.expirationEffectsClaimedAt).toBeNull();

    await expireProposalById(proposal.id, SPACE);

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt).not.toBeNull();
    expect(after.expirationEffectsClaimedAt).toBeNull();
  });

  it("D. falha recuperável: appliedAt continua null e a lease é liberada na hora — próxima execução repara", async () => {
    vi.doMock("@backend/lib/comercial/follow-up", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/comercial/follow-up")
        >();
      return {
        ...actual,
        cancelProposalFollowUps: vi
          .fn()
          .mockRejectedValueOnce(
            new Error("falha simulada nos efeitos de expiração"),
          ),
      };
    });
    // `./repository` já está em cache pelo import ESTÁTICO no topo deste
    // arquivo (usado por todos os outros testes) — sem resetar o registro
    // de módulos ANTES do 1º import dinâmico, `vi.doMock` não teria efeito
    // nenhum (o módulo já avaliado antes não é re-executado com o mock).
    vi.resetModules();
    const { expireProposalById: expireProposalByIdMocked } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    const result = await expireProposalByIdMocked(proposal.id, SPACE);
    // O claim de STATUS (SENT/VIEWED → EXPIRED) já tinha vencido ANTES da
    // falha simulada — a Proposal fica EXPIRED mesmo com os efeitos
    // pendentes (é exatamente o estado que precisa de reparo).
    expect(result?.status).toBe("EXPIRED");

    const stuck = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(stuck.expirationEffectsAppliedAt).toBeNull();
    // Falha "normal" (processo continua vivo pra rodar o catch) — libera a
    // lease na hora, nunca espera o lease de 5 minutos vencer sozinho.
    expect(stuck.expirationEffectsClaimedAt).toBeNull();

    // Retry pelo caminho normal (mock removido) — repara sozinho.
    vi.resetModules();
    vi.doUnmock("@backend/lib/comercial/follow-up");
    const { expireProposalById: expireProposalByIdReal } = await import(
      "./repository"
    );
    const repaired = await expireProposalByIdReal(proposal.id, SPACE);
    expect(repaired?.status).toBe("EXPIRED");

    const fixed = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(fixed.expirationEffectsAppliedAt).not.toBeNull();
    expect(fixed.expirationEffectsClaimedAt).toBeNull();
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    // Não tinha follow-ups criados aqui (proposta avulsa) — só confirma
    // que a 2ª chamada não lançou nem duplicou nada.
    expect(followUps).toHaveLength(0);
  });

  it("E. Proposal EXPIRED 'histórica' (appliedAt já preenchido pelo backfill de rollout): nunca reprocessada, Deal nunca tocado", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });

    // Simula o estado PÓS-backfill de rollout (migration
    // 20260902160115_add_proposal_expiration_claimed_at_backfill): já
    // EXPIRED, `expirationEffectsAppliedAt` já preenchido como "legado
    // processado" — nunca deveria ser reprocessada nem mover o Deal,
    // mesmo tendo Deal vinculado e sendo canônica.
    const legacyAppliedAt = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED", expirationEffectsAppliedAt: legacyAppliedAt },
    });

    const result = await expireProposalById(proposal.id, SPACE);
    expect(result?.status).toBe("EXPIRED");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id); // nunca moveu
    const reloadedProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloadedProposal.expirationEffectsAppliedAt?.getTime()).toBe(
      legacyAppliedAt.getTime(),
    ); // nunca sobrescrito

    // O sweep completo também não a seleciona como candidata.
    await runExpirationSweep();
    const reloadedDeal2 = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal2.stageId).toBe(propostaEnviada.id);
  });

  it("F (hotfix pós-#274, item 2): worker LENTO (não morto) cuja lease vence enquanto ainda roda nunca limpa nem completa a lease de um 2º worker que já assumiu", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    // Worker A: reivindica a lease pelo caminho normal e fica PRESO dentro
    // de `applyExpirationEffects` (só falha depois de liberado) — nunca
    // morto, só lento.
    let enterA!: () => void;
    const enteredA = new Promise<void>((r) => {
      enterA = r;
    });
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => {
      releaseA = r;
    });
    vi.doMock("@backend/lib/comercial/follow-up", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/comercial/follow-up")
        >();
      return {
        ...actual,
        cancelProposalFollowUps: vi.fn().mockImplementation(async () => {
          enterA();
          await gateA;
          throw new Error("falha simulada — A é lento, não morto");
        }),
      };
    });
    // Mesmo motivo do teste D acima: sem resetar o registro de módulos
    // ANTES do 1º import dinâmico, `vi.doMock` não teria efeito (o módulo
    // já foi avaliado antes pelo import ESTÁTICO no topo do arquivo).
    vi.resetModules();
    const { expireProposalById: expireA } = await import("./repository");

    const pendingA = expireA(proposal.id, SPACE);
    await enteredA;

    const claimedByA = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(claimedByA.status).toBe("EXPIRED");
    expect(claimedByA.expirationEffectsClaimedAt).not.toBeNull();
    const aClaimedAt = claimedByA.expirationEffectsClaimedAt!;

    // A lease de A "envelhece" além dos 5 minutos ENQUANTO ele ainda está
    // rodando (preso no gate) — simula exatamente o cenário que o token de
    // propriedade (`myClaimedAt`) existe pra cobrir: worker lento, não
    // morto, cuja lease um 2º worker já considera vencida.
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        expirationEffectsClaimedAt: new Date(
          aClaimedAt.getTime() - EXPIRATION_EFFECTS_LEASE_MS - 5_000,
        ),
      },
    });

    // Worker B: reivindica de verdade (lease de A já parece vencida) e
    // TAMBÉM fica preso — prova que a escrita tardia de A colide com uma
    // lease de B ainda ATIVA, nunca uma já concluída.
    let enterB!: () => void;
    const enteredB = new Promise<void>((r) => {
      enterB = r;
    });
    let releaseB!: () => void;
    const gateB = new Promise<void>((r) => {
      releaseB = r;
    });
    vi.doMock("@backend/lib/comercial/follow-up", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/comercial/follow-up")
        >();
      return {
        ...actual,
        cancelProposalFollowUps: vi.fn().mockImplementation(async () => {
          enterB();
          await gateB;
        }),
      };
    });
    vi.resetModules();
    const { expireProposalById: expireB } = await import("./repository");
    const pendingB = expireB(proposal.id, SPACE);
    await enteredB;

    const claimedByB = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(claimedByB.expirationEffectsClaimedAt).not.toBeNull();
    expect(claimedByB.expirationEffectsClaimedAt!.getTime()).not.toBe(
      aClaimedAt.getTime(),
    );
    const bClaimedAt = claimedByB.expirationEffectsClaimedAt!;

    // A finalmente "termina" (falha) — mas B é o dono de verdade agora, com
    // a lease dele ainda ATIVA (ainda não terminou de rodar os efeitos).
    releaseA();
    await pendingA;

    const afterALateFailure = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    // A não pode ter limpado a lease ATIVA de B nem marcado appliedAt em
    // nome de ninguém — sua escrita de limpeza é condicionada a
    // `expirationEffectsClaimedAt === myClaimedAt (o valor que A mesmo
    // reivindicou)`, que já não bate mais com o valor atual (o de B).
    expect(afterALateFailure.expirationEffectsClaimedAt?.getTime()).toBe(
      bClaimedAt.getTime(),
    );
    expect(afterALateFailure.expirationEffectsAppliedAt).toBeNull();

    // B conclui normalmente — só AGORA appliedAt é preenchido e a lease
    // (a de B, nunca tocada por A) é liberada.
    releaseB();
    await pendingB;

    const finalState = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(finalState.expirationEffectsAppliedAt).not.toBeNull();
    expect(finalState.expirationEffectsClaimedAt).toBeNull();

    vi.doUnmock("@backend/lib/comercial/follow-up");
  });
});

describe("Privacidade do DTO — markers internos de expiração nunca vazam (hotfix final PR 8, item 4)", () => {
  it("H. objeto REAL com os dois markers preenchidos: nenhum vaza em getProposal, getProposalByShareToken nem no JSON", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });
    // Objeto REAL com os dois markers preenchidos de verdade (não um
    // mock/fixture manual) — prova que mesmo com o valor de fato presente
    // na row do Prisma, o DTO nunca carrega a propriedade (o bug real era
    // justamente `...rest` espalhando o campo apesar do tipo o omitir).
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: new Date(),
        expirationEffectsClaimedAt: new Date(),
        shareToken: randomUUID(),
      },
    });

    const dto = await getProposal(proposal.id, SPACE);
    expect(dto).not.toBeNull();
    expect(
      Object.prototype.hasOwnProperty.call(dto, "expirationEffectsAppliedAt"),
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(dto, "expirationEffectsClaimedAt"),
    ).toBe(false);

    // Caminho PÚBLICO (link do cliente) — o mais sensível dos dois, já
    // que é servido sem autenticação nenhuma.
    const publicDto = await getProposalByShareToken(
      (await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } }))
        .shareToken!,
    );
    expect(publicDto).not.toBeNull();
    expect(
      Object.prototype.hasOwnProperty.call(
        publicDto,
        "expirationEffectsAppliedAt",
      ),
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(
        publicDto,
        "expirationEffectsClaimedAt",
      ),
    ).toBe(false);

    // JSON público — a mesma garantia no que efetivamente seria
    // serializado numa resposta HTTP (painel ou link público).
    const json = JSON.parse(JSON.stringify(dto));
    expect(
      Object.prototype.hasOwnProperty.call(json, "expirationEffectsAppliedAt"),
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(json, "expirationEffectsClaimedAt"),
    ).toBe(false);
    const publicJson = JSON.parse(JSON.stringify(publicDto));
    expect(
      Object.prototype.hasOwnProperty.call(
        publicJson,
        "expirationEffectsAppliedAt",
      ),
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(
        publicJson,
        "expirationEffectsClaimedAt",
      ),
    ).toBe(false);
  });
});

describe("Migration corretiva do backfill de expirationEffectsAppliedAt (hotfix pós-#274, item 1)", () => {
  // Nome exato da migration que introduziu a coluna — é o cutoff real de
  // rollout que a migration corretiva usa (nunca um timestamp inventado).
  const ROLLOUT_MIGRATION =
    "20260902142652_add_proposal_expiration_effects_applied_at";

  async function getRolloutAt(): Promise<Date> {
    const rows = await prisma.$queryRaw<{ finished_at: Date }[]>`
      SELECT "finished_at" FROM "_prisma_migrations"
      WHERE "migration_name" = ${ROLLOUT_MIGRATION}
      ORDER BY "finished_at" ASC LIMIT 1
    `;
    if (!rows[0]) {
      throw new Error(
        `Migration de rollout "${ROLLOUT_MIGRATION}" não encontrada em _prisma_migrations — rode "npx prisma migrate deploy" antes deste teste.`,
      );
    }
    return rows[0].finished_at;
  }

  // Reexecuta EXATAMENTE a mesma UPDATE da migration
  // 20260902170424_fix_proposal_expiration_backfill_cutoff — prova o
  // comportamento da SQL de verdade contra fixtures controladas. Não recria
  // um Postgres do zero pra este teste (sem precedente no projeto pra esse
  // tipo de harness, e a aplicação sequencial real da cadeia de migrations
  // já foi confirmada manualmente via `prisma migrate deploy` sobre o banco
  // de desenvolvimento).
  async function runCorrectiveBackfill(): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal"
      SET "expirationEffectsAppliedAt" = NULL
      WHERE "status" = 'EXPIRED'
        AND "expirationEffectsAppliedAt" IS NOT NULL
        AND "updatedAt" >= (
          SELECT "finished_at"
          FROM "_prisma_migrations"
          WHERE "migration_name" = ${ROLLOUT_MIGRATION}
          ORDER BY "finished_at" ASC
          LIMIT 1
        )
    `;
  }

  // `updatedAt` é `@updatedAt` (Prisma gerencia sozinho) — só dá pra forçar
  // um valor arbitrário no passado/futuro via SQL bruto, nunca via
  // `prisma.proposal.update`.
  async function setUpdatedAt(
    proposalId: string,
    updatedAt: Date,
  ): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal" SET "updatedAt" = ${updatedAt} WHERE "id" = ${proposalId}
    `;
  }

  it("histórica (updatedAt ANTES do rollout): appliedAt já preenchido continua preenchido — nunca reprocessada", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    const legacyAppliedAt = new Date(
      rolloutAt.getTime() - 1000 * 60 * 60 * 24 * 30,
    );
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED", expirationEffectsAppliedAt: legacyAppliedAt },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() - 60_000));

    await runCorrectiveBackfill();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt?.getTime()).toBe(
      legacyAppliedAt.getTime(),
    );
  });

  it("nova PROCESSADA (updatedAt DEPOIS do rollout, efeitos já concluídos de verdade pelo mecanismo novo — claimedAt já null): reseta appliedAt mesmo assim, de volta pra fila do sweep", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    // Simula uma expiração nova que terminou de verdade: `appliedAt`
    // preenchido, `claimedAt` já de volta a null (mesmo estado final que o
    // teste C, acima, comprova pro fluxo normal de sucesso).
    const realAppliedAt = new Date(rolloutAt.getTime() + 1000 * 60 * 60);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: realAppliedAt,
        expirationEffectsClaimedAt: null,
      },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));

    await runCorrectiveBackfill();

    // A migration NÃO tenta distinguir "processada de verdade" de
    // "interrompida" quando as duas são posteriores ao rollout (ver
    // comentário da própria migration: reprocessar uma já concluída é
    // seguro, os passos de `applyExpirationEffects` são idempotentes) — o
    // ponto deste teste é travar esse comportamento deliberado, pra uma
    // futura reescrita "mais esperta" da migration nunca introduzir uma
    // condição que ACERTE este caso mas ERRE o caso realmente interrompido
    // (indistinguível pela mesma SQL).
    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt).toBeNull();
  });

  it("nova INTERROMPIDA (updatedAt DEPOIS do rollout, processamento nunca terminou de verdade — claimedAt ainda preenchido): reseta appliedAt, volta pra fila do sweep", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    // Simula exatamente o bug que esta migration corrige: o backfill AMPLO
    // anterior marcou `appliedAt` mesmo com a lease ainda presa (efeitos
    // nunca terminaram de rodar de verdade).
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: new Date(rolloutAt.getTime() + 1000 * 60),
        expirationEffectsClaimedAt: new Date(rolloutAt.getTime() + 1000 * 30),
      },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));

    await runCorrectiveBackfill();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt).toBeNull();
    // A migration só mexe em `appliedAt` — nunca decide nada a partir de
    // `claimedAt` (a Proposal volta pra fila do sweep normal, que já sabe
    // reivindicar a lease de novo do jeito de sempre).
    expect(after.expirationEffectsClaimedAt?.getTime()).toBe(
      rolloutAt.getTime() + 1000 * 30,
    );

    // Idempotente (comentário da própria migration): rodar de novo não
    // muda nada na 2ª vez.
    await runCorrectiveBackfill();
    const afterTwice = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterTwice.expirationEffectsAppliedAt).toBeNull();
  });
});

describe("Migration corretiva do sinal de evento (hotfix pós-#275, item 1 restante)", () => {
  // Mesmo corte de rollout das migrations anteriores — reutilizado, nunca
  // reinventado.
  const ROLLOUT_MIGRATION =
    "20260902142652_add_proposal_expiration_effects_applied_at";

  async function getRolloutAt(): Promise<Date> {
    const rows = await prisma.$queryRaw<{ finished_at: Date }[]>`
      SELECT "finished_at" FROM "_prisma_migrations"
      WHERE "migration_name" = ${ROLLOUT_MIGRATION}
      ORDER BY "finished_at" ASC LIMIT 1
    `;
    if (!rows[0]) {
      throw new Error(
        `Migration de rollout "${ROLLOUT_MIGRATION}" não encontrada em _prisma_migrations — rode "npx prisma migrate deploy" antes deste teste.`,
      );
    }
    return rows[0].finished_at;
  }

  // Reexecuta EXATAMENTE a SQL da migration
  // 20260902184840_fix_proposal_expiration_backfill_event_signal — a NOVA
  // migration aditiva (nunca edita a anterior, já mergeada em main).
  async function runEventSignalBackfill(): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal" AS p
      SET "expirationEffectsAppliedAt" = NULL
      WHERE p."status" = 'EXPIRED'
        AND p."expirationEffectsAppliedAt" IS NOT NULL
        AND p."updatedAt" >= (
          SELECT "finished_at"
          FROM "_prisma_migrations"
          WHERE "migration_name" = ${ROLLOUT_MIGRATION}
          ORDER BY "finished_at" ASC
          LIMIT 1
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "CommercialFlowEvent" e
          WHERE e."proposalId" = p.id
            AND e."type" = 'proposal.expired'
        )
    `;
  }

  async function setUpdatedAt(
    proposalId: string,
    updatedAt: Date,
  ): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal" SET "updatedAt" = ${updatedAt} WHERE "id" = ${proposalId}
    `;
  }

  async function logExpiredEvent(proposal: {
    id: string;
    dealId?: string | null;
  }): Promise<void> {
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.expired",
        proposalId: proposal.id,
        dealId: proposal.dealId ?? null,
        message: "Proposta expirou sem aceite.",
      },
    });
  }

  it("A. histórica (updatedAt ANTES do rollout): permanece applied, com ou sem evento", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    const legacyAppliedAt = new Date(
      rolloutAt.getTime() - 1000 * 60 * 60 * 24 * 30,
    );
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED", expirationEffectsAppliedAt: legacyAppliedAt },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() - 60_000));

    await runEventSignalBackfill();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt?.getTime()).toBe(
      legacyAppliedAt.getTime(),
    );
  });

  it("B. pós-rollout COMPLETA (proposal.expired existe, sem Deal): permanece applied — a nova migration NUNCA reabre uma expiração já concluída", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    const realAppliedAt = new Date(rolloutAt.getTime() + 1000 * 60 * 60);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: realAppliedAt,
        expirationEffectsClaimedAt: null,
      },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent(proposal);

    await runEventSignalBackfill();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    // Diferença chave em relação à migration anterior (20260902170424):
    // com o evento presente, esta NUNCA reseta.
    expect(after.expirationEffectsAppliedAt?.getTime()).toBe(
      realAppliedAt.getTime(),
    );
  });

  it("C. pós-rollout INTERROMPIDA (proposal.expired NÃO existe): appliedAt vira NULL, volta pra fila do sweep", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: new Date(rolloutAt.getTime() + 1000 * 60),
        expirationEffectsClaimedAt: new Date(rolloutAt.getTime() + 1000 * 30),
      },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    // Nenhum evento 'proposal.expired' criado — é exatamente o sinal de
    // que os efeitos não terminaram.

    await runEventSignalBackfill();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.expirationEffectsAppliedAt).toBeNull();
  });

  it("D. pós-rollout com evento existente MAS estado ambíguo (Deal com dealId vinculado, ainda na etapa pré-expiração): migration NÃO altera automaticamente — vira candidata de auditoria manual", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    const realAppliedAt = new Date(rolloutAt.getTime() + 1000 * 60 * 60);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "EXPIRED",
        expirationEffectsAppliedAt: realAppliedAt,
        expirationEffectsClaimedAt: null,
      },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent(proposal);
    // O Deal NUNCA chegou a mover pra renegociação — sinal (não prova) de
    // que `moveDealToRenegotiation` pode ter ficado pra trás.

    await runEventSignalBackfill();

    const afterProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    // Não reabre — mesmo comportamento do caso B (SQL não distingue os
    // dois, de propósito, ver comentário da migration).
    expect(afterProposal.expirationEffectsAppliedAt?.getTime()).toBe(
      realAppliedAt.getTime(),
    );
    const afterDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterDeal.stageId).toBe(propostaEnviada.id); // migration nunca mexe no Deal
    // A auditoria (`findAmbiguousExpirationEffectsCandidates`) tem sua
    // própria suíte, com fixtures que refletem o estado REALISTA
    // pós-cadeia (appliedAt já NULL — ver describe block dedicado, revisado
    // no hotfix pós-#276): este teste aqui olha só pro comportamento
    // ISOLADO da SQL desta migration específica.
  });

  it("E. idempotência: rodar a SQL 2x produz o mesmo resultado", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposalNoEvent = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    const proposalWithEvent = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    for (const p of [proposalNoEvent, proposalWithEvent]) {
      await prisma.proposal.update({
        where: { id: p.id },
        data: {
          status: "EXPIRED",
          expirationEffectsAppliedAt: new Date(rolloutAt.getTime() + 60_000),
        },
      });
      await setUpdatedAt(p.id, new Date(rolloutAt.getTime() + 60_000));
    }
    await logExpiredEvent(proposalWithEvent);

    await runEventSignalBackfill();
    const firstPass = await prisma.proposal.findMany({
      where: { id: { in: [proposalNoEvent.id, proposalWithEvent.id] } },
    });

    await runEventSignalBackfill();
    const secondPass = await prisma.proposal.findMany({
      where: { id: { in: [proposalNoEvent.id, proposalWithEvent.id] } },
    });

    for (const p of firstPass) {
      const again = secondPass.find((s) => s.id === p.id)!;
      expect(again.expirationEffectsAppliedAt?.getTime()).toBe(
        p.expirationEffectsAppliedAt?.getTime(),
      );
    }
  });
});

describe("findAmbiguousExpirationEffectsCandidates — auditoria manual, somente leitura (hotfix pós-#276)", () => {
  const ROLLOUT_MIGRATION =
    "20260902142652_add_proposal_expiration_effects_applied_at";

  async function getRolloutAt(): Promise<Date> {
    const rows = await prisma.$queryRaw<{ finished_at: Date }[]>`
      SELECT "finished_at" FROM "_prisma_migrations"
      WHERE "migration_name" = ${ROLLOUT_MIGRATION}
      ORDER BY "finished_at" ASC LIMIT 1
    `;
    return rows[0].finished_at;
  }

  async function setUpdatedAt(
    proposalId: string,
    updatedAt: Date,
  ): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal" SET "updatedAt" = ${updatedAt} WHERE "id" = ${proposalId}
    `;
  }

  async function logExpiredEvent(proposal: {
    id: string;
    dealId?: string | null;
    tenantId?: string;
    space?: string;
  }): Promise<void> {
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: proposal.tenantId ?? TENANT_ID,
        space: proposal.space ?? SPACE,
        type: "proposal.expired",
        proposalId: proposal.id,
        dealId: proposal.dealId ?? null,
        message: "Proposta expirou sem aceite.",
      },
    });
  }

  // Estado REALISTA pós-cadeia #274→#275→#276: uma Proposal "ambígua" (ou
  // uma "interrompida sem evento") sempre chega com appliedAt já NULL — o
  // #275 já zerou amplamente, o #276 nunca restaura. Nenhum teste aqui
  // simula appliedAt ainda preenchido: essa forma não existe mais na
  // prática pra nenhuma Proposal pós-rollout tocada pela cadeia real.

  it("nunca lista Proposal sem Deal (evento já prova conclusão total — nada ambíguo sem um 3º passo pra falhar)", async () => {
    const rolloutAt = await getRolloutAt();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" }, // appliedAt permanece null (default)
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent(proposal);

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(candidates.some((c) => c.proposalId === proposal.id)).toBe(false);
  });

  it("nunca lista Proposal SEM evento (é a interrompida antes do log — reparo automático de expireProposalById cuida dela, não é 'ambígua')", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    // Sem evento de propósito.

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(candidates.some((c) => c.proposalId === proposal.id)).toBe(false);
  });

  it("nunca lista Proposal histórica (updatedAt antes do rollout), mesmo com Deal e evento", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() - 60_000));
    await logExpiredEvent(proposal);

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(candidates.some((c) => c.proposalId === proposal.id)).toBe(false);
  });

  it("lista Proposal pós-rollout com Deal + evento + appliedAt null, com dealStageSlug/dealCategory como contexto informativo (nunca como filtro)", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();

    // Candidata 1: Deal JÁ em renegociação (parece bem resolvida — mesmo
    // assim entra na lista, porque SQL não pode confirmar com certeza).
    const dealMoved = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
    );
    const proposalMoved = await createTestProposal({
      clientId: client.id,
      dealId: dealMoved.id,
      status: "SENT",
    });
    // Candidata 2: Deal ainda na etapa pré-expiração (sinal de
    // incompletude).
    const dealStuck = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposalStuck = await createTestProposal({
      clientId: client.id,
      dealId: dealStuck.id,
      status: "SENT",
    });

    for (const p of [proposalMoved, proposalStuck]) {
      await prisma.proposal.update({
        where: { id: p.id },
        data: { status: "EXPIRED" },
      });
      await setUpdatedAt(p.id, new Date(rolloutAt.getTime() + 60_000));
      await logExpiredEvent(p);
    }

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    const movedCandidate = candidates.find(
      (c) => c.proposalId === proposalMoved.id,
    );
    const stuckCandidate = candidates.find(
      (c) => c.proposalId === proposalStuck.id,
    );
    // As DUAS aparecem — a auditoria nunca filtra por esse sinal sozinha.
    expect(movedCandidate).toBeDefined();
    expect(stuckCandidate).toBeDefined();
    expect(movedCandidate?.dealStageSlug).toBe("renegociacao");
    expect(stuckCandidate?.dealStageSlug).toBe("proposta_enviada");
  });

  it("E. cross-space: candidata em 'solar' nunca aparece auditando 'marketing' (Deal/PipelineStage também escopados no JOIN)", async () => {
    const rolloutAt = await getRolloutAt();
    const otherSpace = "solar";
    const pipeline = await getDefaultPipeline(TENANT_ID, otherSpace);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: otherSpace,
        companyName: `Cliente solar ${randomUUID()}`,
        personType: "PF",
        cpfCnpj: "111.444.777-35",
        email: `solar-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
      },
    });
    clientIds.push(client.id);
    const deal = await prisma.deal.create({
      data: {
        tenantId: TENANT_ID,
        space: otherSpace,
        title: `Deal solar ${randomUUID()}`,
        pipelineId: propostaEnviada.pipelineId,
        stageId: propostaEnviada.id,
        stage: propostaEnviada.category as never,
      },
    });
    dealIds.push(deal.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: otherSpace,
        dealId: deal.id,
        clientId: client.id,
        title: `Proposta solar ${randomUUID()}`,
        items: [],
        total: 1000,
        status: "EXPIRED",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent({ ...proposal, space: otherSpace });

    // Candidata REAL em "solar" — confirma que o fixture bate no critério
    // quando auditado no espaço certo...
    const solarCandidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: otherSpace,
      rolloutAt,
    });
    expect(solarCandidates.some((c) => c.proposalId === proposal.id)).toBe(
      true,
    );

    // ...mas NUNCA vaza pra uma auditoria de "marketing".
    const marketingCandidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(marketingCandidates.some((c) => c.proposalId === proposal.id)).toBe(
      false,
    );
  });

  it("F. cross-tenant: candidata de outro tenant nunca aparece auditando o tenant correto", async () => {
    const rolloutAt = await getRolloutAt();
    const otherTenantId = `outro-tenant-${randomUUID().slice(0, 8)}`;
    const pipeline = await getDefaultPipeline(otherTenantId, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await prisma.client.create({
      data: {
        tenantId: otherTenantId,
        space: SPACE,
        companyName: `Cliente outro tenant ${randomUUID()}`,
        personType: "PF",
        cpfCnpj: "111.444.777-35",
        email: `outro-tenant-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
      },
    });
    clientIds.push(client.id);
    const deal = await prisma.deal.create({
      data: {
        tenantId: otherTenantId,
        space: SPACE,
        title: `Deal outro tenant ${randomUUID()}`,
        pipelineId: propostaEnviada.pipelineId,
        stageId: propostaEnviada.id,
        stage: propostaEnviada.category as never,
      },
    });
    dealIds.push(deal.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: otherTenantId,
        space: SPACE,
        dealId: deal.id,
        clientId: client.id,
        title: `Proposta outro tenant ${randomUUID()}`,
        items: [],
        total: 1000,
        status: "EXPIRED",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent({ ...proposal, tenantId: otherTenantId });

    const otherTenantCandidates =
      await findAmbiguousExpirationEffectsCandidates({
        tenantId: otherTenantId,
        space: SPACE,
        rolloutAt,
      });
    expect(
      otherTenantCandidates.some((c) => c.proposalId === proposal.id),
    ).toBe(true);

    const leadforgeCandidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(leadforgeCandidates.some((c) => c.proposalId === proposal.id)).toBe(
      false,
    );
  });
});

describe("Estado final da cadeia #274→#277 — regra autoritativa de reparo via runExpirationSweep (hotfix pós-#276, estendido no finalíssimo pós-#277)", () => {
  // As fixtures A/B/C abaixo (`logExpiredEvent`, sem nunca criar
  // `proposal.expiration_processing_started`) já representam fielmente o
  // caso "legado SEM o marcador novo" — exatamente o que o hotfix
  // finalíssimo pós-#277 chama de "sem started": continuam cobrindo os
  // cenários C/D do pedido daquele round sem precisar de fixtures novas.
  const ROLLOUT_MIGRATION =
    "20260902142652_add_proposal_expiration_effects_applied_at";

  async function getRolloutAt(): Promise<Date> {
    const rows = await prisma.$queryRaw<{ finished_at: Date }[]>`
      SELECT "finished_at" FROM "_prisma_migrations"
      WHERE "migration_name" = ${ROLLOUT_MIGRATION}
      ORDER BY "finished_at" ASC LIMIT 1
    `;
    return rows[0].finished_at;
  }

  async function setUpdatedAt(
    proposalId: string,
    updatedAt: Date,
  ): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "Proposal" SET "updatedAt" = ${updatedAt} WHERE "id" = ${proposalId}
    `;
  }

  async function logExpiredEvent(proposal: {
    id: string;
    dealId?: string | null;
  }): Promise<void> {
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.expired",
        proposalId: proposal.id,
        dealId: proposal.dealId ?? null,
        message: "Proposta expirou sem aceite.",
      },
    });
  }

  it("A. EXPIRED pós-rollout, appliedAt null, SEM proposal.expired: sweep repara — efeitos executam, appliedAt preenchido", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await createProposalFollowUps(proposal.id);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" }, // interrompida ANTES do log — sem evento
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));

    await runExpirationSweep();

    const afterProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterProposal.expirationEffectsAppliedAt).not.toBeNull();
    expect(afterProposal.expirationEffectsClaimedAt).toBeNull();
    const event = await prisma.commercialFlowEvent.findFirst({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(event).not.toBeNull();
    const afterDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterDeal.stageId).toBe(renegociacao.id);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.every((f) => f.status === "CANCELLED")).toBe(true);
  });

  it("B. EXPIRED pós-rollout, appliedAt null, COM proposal.expired, Deal em OUTRA etapa não-terminal: sweep não move o Deal, não cria Task, appliedAt continua null, aparece na auditoria", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent(proposal);

    await runExpirationSweep();

    const afterProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterProposal.expirationEffectsAppliedAt).toBeNull();
    expect(afterProposal.expirationEffectsClaimedAt).toBeNull();
    const afterDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterDeal.stageId).toBe(propostaEnviada.id); // nunca moveu
    const tasks = await prisma.task.findMany({
      where: { dealId: deal.id, type: "FOLLOW_UP" },
    });
    expect(tasks).toHaveLength(0); // nenhuma Task de renegociação criada

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    expect(candidates.some((c) => c.proposalId === proposal.id)).toBe(true);
  });

  it("C. mesmo caso B, mas Deal JÁ em renegociação: também não reprocessa automaticamente, aparece na auditoria pra revisão", async () => {
    const rolloutAt = await getRolloutAt();
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "EXPIRED" },
    });
    await setUpdatedAt(proposal.id, new Date(rolloutAt.getTime() + 60_000));
    await logExpiredEvent(proposal);

    await runExpirationSweep();

    const afterProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterProposal.expirationEffectsAppliedAt).toBeNull();
    const tasks = await prisma.task.findMany({
      where: { dealId: deal.id, type: "FOLLOW_UP" },
    });
    expect(tasks).toHaveLength(0); // nunca duplica a Task de renegociação

    const candidates = await findAmbiguousExpirationEffectsCandidates({
      tenantId: TENANT_ID,
      space: SPACE,
      rolloutAt,
    });
    const candidate = candidates.find((c) => c.proposalId === proposal.id);
    expect(candidate).toBeDefined();
    expect(candidate?.dealStageSlug).toBe("renegociacao");
  });

  it("D. expiração NOVA (claim SENT→EXPIRED vencido NESTA chamada): mesmo criando proposal.expired durante o próprio fluxo, esta execução termina normalmente — appliedAt preenchido, nunca bloqueada pela regra de reparo", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    // Proposal SENT normal, validade vencida — nenhum marker tocado ainda,
    // nenhum evento existe: é uma expiração de verdade, não um reparo.
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
      validUntil: new Date(Date.now() - 3 * 86_400_000),
    });

    await runExpirationSweep();

    const afterProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterProposal.status).toBe("EXPIRED");
    expect(afterProposal.expirationEffectsAppliedAt).not.toBeNull();
    expect(afterProposal.expirationEffectsClaimedAt).toBeNull();
    const afterDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(afterDeal.stageId).toBe(renegociacao.id);
  });
});

describe("proposal.expiration_processing_started — marcador atômico do protocolo novo (hotfix finalíssimo pós-#277)", () => {
  it("A. claim SENT/VIEWED→EXPIRED e o marcador started commitam ATOMICAMENTE — exatamente 1 evento, sempre junto com a transição", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });

    const result = await expireProposalById(proposal.id, SPACE);
    expect(result?.status).toBe("EXPIRED");

    const startedEvents = await prisma.commercialFlowEvent.findMany({
      where: {
        proposalId: proposal.id,
        type: "proposal.expiration_processing_started",
      },
    });
    expect(startedEvents).toHaveLength(1);
    // Sem PII na mensagem — só o marcador do protocolo.
    expect(startedEvents[0].message).not.toMatch(/@|\d{2,}/);
  });

  it("B. falha DEPOIS de proposal.expired e ANTES de mover o Deal: retry seguinte retoma com segurança (o marcador started prova protocolo novo) — Deal vai pra renegociação, Task 1x, appliedAt preenchido só no fim", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;
    const client = await createTestClient();
    const deal = await createDealAtStage(
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: true,
    });

    // 1ª tentativa: moveDealToRenegotiation falha DEPOIS que
    // cancelProposalFollowUps e o log de proposal.expired já rodaram —
    // exatamente a janela que o legado antigo não conseguia distinguir de
    // "já tudo concluído".
    vi.doMock("@backend/lib/crm/repository", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/crm/repository")>();
      return {
        ...actual,
        moveDealToRenegotiation: vi
          .fn()
          .mockRejectedValueOnce(
            new Error("falha simulada — move interrompido"),
          ),
      };
    });
    vi.resetModules();
    const { expireProposalById: expireFirstAttempt } = await import(
      "./repository"
    );

    const firstResult = await expireFirstAttempt(proposal.id, SPACE);
    expect(firstResult?.status).toBe("EXPIRED");

    const afterFirst = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterFirst.expirationEffectsAppliedAt).toBeNull();
    expect(afterFirst.expirationEffectsClaimedAt).toBeNull(); // liberada na falha
    const startedAfterFirst = await prisma.commercialFlowEvent.count({
      where: {
        proposalId: proposal.id,
        type: "proposal.expiration_processing_started",
      },
    });
    expect(startedAfterFirst).toBe(1);
    const expiredAfterFirst = await prisma.commercialFlowEvent.count({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(expiredAfterFirst).toBe(1); // já logado — sobreviveu à falha
    const dealAfterFirst = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterFirst.stageId).toBe(propostaEnviada.id); // nunca moveu

    // 2ª tentativa (retry real, sem mock): claim.count !== 1 (já EXPIRED),
    // mas o marcador `started` prova protocolo novo — retoma os efeitos
    // com segurança, mesmo com proposal.expired já existente.
    vi.resetModules();
    vi.doUnmock("@backend/lib/crm/repository");
    const { expireProposalById: expireRetry } = await import("./repository");

    const retryResult = await expireRetry(proposal.id, SPACE);
    expect(retryResult?.status).toBe("EXPIRED");

    const afterRetry = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(afterRetry.expirationEffectsAppliedAt).not.toBeNull();
    expect(afterRetry.expirationEffectsClaimedAt).toBeNull();
    const expiredAfterRetry = await prisma.commercialFlowEvent.count({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(expiredAfterRetry).toBe(1); // nunca duplicado
    const dealAfterRetry = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterRetry.stageId).toBe(renegociacao.id); // moveu de verdade
    const tasks = await prisma.task.findMany({
      where: { dealId: deal.id, type: "FOLLOW_UP" },
    });
    expect(tasks).toHaveLength(1); // Task de renegociação exatamente 1x
  });

  it("E. 2 workers concorrentes na MESMA expiração nova: started exatamente 1x, lease continua correta, efeitos rodam 1x", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });

    const [r1, r2] = await Promise.all([
      expireProposalById(proposal.id, SPACE),
      expireProposalById(proposal.id, SPACE),
    ]);
    expect(r1?.status).toBe("EXPIRED");
    expect(r2?.status).toBe("EXPIRED");

    const startedEvents = await prisma.commercialFlowEvent.count({
      where: {
        proposalId: proposal.id,
        type: "proposal.expiration_processing_started",
      },
    });
    expect(startedEvents).toBe(1); // só quem venceu o claim cria o marcador
    const expiredEvents = await prisma.commercialFlowEvent.count({
      where: { proposalId: proposal.id, type: "proposal.expired" },
    });
    expect(expiredEvents).toBe(1);

    const final = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(final.expirationEffectsAppliedAt).not.toBeNull();
    expect(final.expirationEffectsClaimedAt).toBeNull();
  });
});
