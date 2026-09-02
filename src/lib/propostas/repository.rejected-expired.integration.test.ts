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
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@/lib/prisma";
import { getDefaultPipeline } from "@/lib/crm/pipelines/repository";
import { createProposalFollowUps } from "@/lib/comercial/follow-up";
import {
  updateProposal,
  markExpiredIfPastDue,
  expireProposalById,
  renegotiateRejectedProposal,
  getProposal,
} from "./repository";
import { runExpirationSweep } from "@/lib/comercial/expiracao";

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
      validUntil: new Date(Date.now() - 60_000),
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
      validUntil: new Date(Date.now() - 60_000),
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
      validUntil: new Date(Date.now() - 60_000),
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
      validUntil: new Date(Date.now() - 60_000),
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
      validUntil: new Date(Date.now() - 60_000),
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
      validUntil: new Date(Date.now() - 60_000),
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
