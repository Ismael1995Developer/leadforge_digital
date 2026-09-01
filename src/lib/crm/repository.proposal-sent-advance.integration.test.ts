/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `advanceDealOnProposalSent` (PR 6, §11/§12): avança o Deal pra
 * "Proposta Enviada" quando uma Proposal SUA é enviada, só a partir de
 * etapas pré-proposta reais do pipeline (resolvidas por SLUG, nunca por
 * categoria — Negociação e Renegociação compartilham `NEGOTIATION`, mas só
 * Negociação pode avançar), só quando a Proposal enviada é a
 * canônica/atual do Deal, e nunca regride nem inventa a etapa alvo.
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
import { advanceDealOnProposalSent } from "./repository";
import {
  createPipeline,
  deleteStage,
  getDefaultPipeline,
} from "./pipelines/repository";

const dealIds: string[] = [];
const proposalIds: string[] = [];
const tenantIds: string[] = [];

async function setupPipeline(tenantId: string, space = "marketing") {
  tenantIds.push(tenantId);
  const pipeline = await getDefaultPipeline(tenantId, space);
  const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
  return { pipeline, stages };
}

async function createDealAtStage(
  tenantId: string,
  space: string,
  stageId: string,
  pipelineId: string,
  category: string,
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space,
      title: `Deal teste avanço proposta ${randomUUID()}`,
      pipelineId,
      stageId,
      stage: category as never,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createSentProposal(
  tenantId: string,
  space: string,
  dealId: string,
  overrides: { isCurrent?: boolean; status?: "DRAFT" | "SENT" } = {},
) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId,
      space,
      dealId,
      title: `Proposta teste avanço ${randomUUID()}`,
      items: [],
      total: 1000,
      status: overrides.status ?? "SENT",
      isCurrent: overrides.isCurrent ?? true,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

afterEach(async () => {
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: dealIds } },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  tenantIds.splice(0);
});

describe("advanceDealOnProposalSent — allowlist de origem por SLUG real (nunca categoria)", () => {
  it.each([
    "novo_lead",
    "abordagem",
    "diagnostico",
    "qualificacao",
    "negociacao",
  ])(
    "avança de '%s' pra proposta_enviada quando a Proposal SENT é a canônica",
    async (slug) => {
      const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
      const { stages } = await setupPipeline(tenantId);
      const source = stages.get(slug)!;
      const propostaEnviada = stages.get("proposta_enviada")!;
      const deal = await createDealAtStage(
        tenantId,
        "marketing",
        source.id,
        source.pipelineId,
        source.category,
      );
      const proposal = await createSentProposal(tenantId, "marketing", deal.id);

      const result = await advanceDealOnProposalSent(
        deal.id,
        tenantId,
        "marketing",
        proposal.id,
      );
      expect(result.moved).toBe(true);

      const after = await prisma.deal.findUniqueOrThrow({
        where: { id: deal.id },
      });
      expect(after.stageId).toBe(propostaEnviada.id);

      const events = await prisma.commercialFlowEvent.findMany({
        where: { dealId: deal.id, type: "deal.stage_changed" },
      });
      expect(events).toHaveLength(1);
    },
  );

  it.each(["renegociacao", "proposta_enviada", "fechado", "perdido"])(
    "NUNCA avança a partir de '%s' (renegociação, já lá, WON ou LOST)",
    async (slug) => {
      const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
      const { stages } = await setupPipeline(tenantId);
      const source = stages.get(slug)!;
      const deal = await createDealAtStage(
        tenantId,
        "marketing",
        source.id,
        source.pipelineId,
        source.category,
      );
      const proposal = await createSentProposal(tenantId, "marketing", deal.id);

      const result = await advanceDealOnProposalSent(
        deal.id,
        tenantId,
        "marketing",
        proposal.id,
      );
      expect(result.moved).toBe(false);

      const after = await prisma.deal.findUniqueOrThrow({
        where: { id: deal.id },
      });
      expect(after.stageId).toBe(source.id); // intocado
    },
  );

  it("pipeline SEM a etapa proposta_enviada: no-op silencioso, nunca lança", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages } = await setupPipeline(tenantId);
    const propostaEnviada = stages.get("proposta_enviada")!;
    const diagnostico = stages.get("diagnostico")!;
    await deleteStage(tenantId, "marketing", propostaEnviada.id);

    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
    );
    const proposal = await createSentProposal(tenantId, "marketing", deal.id);

    await expect(
      advanceDealOnProposalSent(deal.id, tenantId, "marketing", proposal.id),
    ).resolves.toEqual({ moved: false });

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnostico.id); // intocado
  });

  it("Proposal enviada NÃO é a canônica/atual do Deal (alternativa): não move", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
    );
    // canônica é OUTRA proposta (isCurrent: true) — a que está sendo
    // "enviada" aqui é uma alternativa não-flagada.
    await createSentProposal(tenantId, "marketing", deal.id, {
      isCurrent: true,
    });
    const alternativa = await createSentProposal(
      tenantId,
      "marketing",
      deal.id,
      { isCurrent: false },
    );

    const result = await advanceDealOnProposalSent(
      deal.id,
      tenantId,
      "marketing",
      alternativa.id,
    );
    expect(result.moved).toBe(false);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnostico.id); // intocado
  });

  it("já está em proposta_enviada: idempotente, no-op sem duplicar evento", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages } = await setupPipeline(tenantId);
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      propostaEnviada.id,
      propostaEnviada.pipelineId,
      propostaEnviada.category,
    );
    const proposal = await createSentProposal(tenantId, "marketing", deal.id);

    const result = await advanceDealOnProposalSent(
      deal.id,
      tenantId,
      "marketing",
      proposal.id,
    );
    expect(result.moved).toBe(false);
    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(0);
  });

  it("2 chamadas concorrentes (Promise.all) pro MESMO Deal: só 1 transição efetiva, sem duplicar evento", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
    );
    const proposal = await createSentProposal(tenantId, "marketing", deal.id);

    const [r1, r2] = await Promise.all([
      advanceDealOnProposalSent(deal.id, tenantId, "marketing", proposal.id),
      advanceDealOnProposalSent(deal.id, tenantId, "marketing", proposal.id),
    ]);
    const movedCount = [r1, r2].filter((r) => r.moved).length;
    expect(movedCount).toBe(1);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(propostaEnviada.id);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(1);
  });
});

describe("advanceDealOnProposalSent — pipeline sempre relido sob lock (revisão final #260, blocker 1)", () => {
  it("espaço com 2 pipelines ativas (mesmos slugs padrão): resolve 'proposta_enviada' DA PIPELINE do Deal, nunca da outra", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages: stagesA } = await setupPipeline(tenantId);
    const pipelineB = await createPipeline(tenantId, "marketing", {
      name: "Segunda pipeline",
    });
    const stagesB = new Map(pipelineB.stages.map((s) => [s.slug, s]));
    // Confirma que as 2 pipelines têm etapas DISTINTAS com o mesmo slug —
    // é exatamente essa ambiguidade que a resolução sob lock precisa
    // continuar escapando mesmo depois de eliminar a leitura pré-lock.
    expect(stagesA.get("proposta_enviada")!.id).not.toBe(
      stagesB.get("proposta_enviada")!.id,
    );

    const diagnosticoB = stagesB.get("diagnostico")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnosticoB.id,
      diagnosticoB.pipelineId,
      diagnosticoB.category,
    );
    const proposal = await createSentProposal(tenantId, "marketing", deal.id);

    const result = await advanceDealOnProposalSent(
      deal.id,
      tenantId,
      "marketing",
      proposal.id,
    );
    expect(result.moved).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(stagesB.get("proposta_enviada")!.id);
    expect(after.pipelineId).toBe(pipelineB.id);
    expect(after.stageId).not.toBe(stagesA.get("proposta_enviada")!.id);
  });

  it("Deal.stageId aponta pra uma PipelineStage de OUTRO pipeline (dado inconsistente): fail-closed, nunca usa a stage cruzada", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages: stagesA } = await setupPipeline(tenantId);
    const pipelineB = await createPipeline(tenantId, "marketing", {
      name: "Segunda pipeline",
    });

    // Estado inconsistente proposital: Deal.pipelineId aponta pra B, mas
    // Deal.stageId aponta pra uma etapa que pertence a A — nunca deveria
    // acontecer pelo app, mas a validação sob lock precisa recusar, não
    // "adivinhar" nenhuma das duas.
    const diagnosticoA = stagesA.get("diagnostico")!;
    const deal = await prisma.deal.create({
      data: {
        tenantId,
        space: "marketing",
        title: `Deal teste cross-pipeline ${randomUUID()}`,
        pipelineId: pipelineB.id,
        stageId: diagnosticoA.id,
        stage: diagnosticoA.category as never,
      },
    });
    dealIds.push(deal.id);
    const proposal = await createSentProposal(tenantId, "marketing", deal.id);

    const result = await advanceDealOnProposalSent(
      deal.id,
      tenantId,
      "marketing",
      proposal.id,
    );
    expect(result.moved).toBe(false);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnosticoA.id); // intocado
  });
});
