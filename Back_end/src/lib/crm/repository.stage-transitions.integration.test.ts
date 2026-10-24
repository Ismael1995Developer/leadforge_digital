/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `concludeDiagnosis`/`concludeQualification` (PR 5, §7/§8) e a
 * proteção contra bypass via DnD direto em `moveDeal` (revisão final #253,
 * item 3): entrar em Qualificação ou Negociação por `moveDeal` é bloqueio
 * CATEGÓRICO (nunca uma segunda validação) — só as ações dedicadas garantem
 * lock+idempotência+evento, então arrastar o card é rejeitado mesmo quando
 * o Diagnóstico está 11/11 ou o Client está qualificado. Reordenar dentro
 * da MESMA coluna continua permitido. Cobre também concorrência real
 * (Promise.all contra Postgres, sem mock) — duas chamadas simultâneas nunca
 * duplicam a transição nem o evento.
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
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return { ...actual, getCurrentTenantId: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { ConflictError } from "@backend/lib/api-errors";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  concludeDiagnosis,
  concludeQualification,
  moveDeal,
} from "./repository";
import {
  createPipeline,
  getDefaultPipeline,
  updateStage,
} from "./pipelines/repository";
import { acquireStageTransitionLock } from "./stage-lock";
import type { CommercialDiagnosis } from "./commercial-diagnosis";

/**
 * Segura o MESMO lock advisory que `moveDeal` disputa e, AINDA segurando,
 * commita a escrita que um 2º ator faria de verdade — técnica já usada em
 * `repository.recovery-window.integration.test.ts` pra provar concorrência
 * real (Postgres de verdade, sem mock) de forma determinística: quem chama
 * `moveDeal` depois só consegue entrar DEPOIS do commit abaixo, nunca por
 * coincidência de timing.
 */
function holdDealLockAndWrite(
  tenantId: string,
  space: string,
  dealId: string,
  write: (
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  ) => Promise<unknown>,
) {
  let release!: () => void;
  const canRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const held = prisma.$transaction(async (tx) => {
    await acquireStageTransitionLock(tx, tenantId, space, dealId);
    await write(tx);
    locked();
    await canRelease;
  });
  return { release, isLocked, held };
}

const dealIds: string[] = [];
const clientIds: string[] = [];
const tenantIds: string[] = [];

function useTenant(tenantId: string) {
  vi.mocked(getCurrentTenantId).mockResolvedValue(tenantId);
}

const COMPLETE_DIAGNOSIS: CommercialDiagnosis = {
  presencaDigital: {
    site: "SIM",
    googleBusinessProfile: "SIM",
    instagram: "SIM",
    facebook: "SIM",
  },
  aquisicao: { metaAds: "SIM", googleAds: "SIM", outrosCanais: null },
  atendimento: { whatsappComercial: "SIM", crm: "SIM", automacoes: "SIM" },
  negocio: {
    objetivoPrincipal: ["Automatizar processos"],
    principaisDores: ["Poucas Vendas"],
    observacoes: null,
  },
  updatedAt: new Date().toISOString(),
};

async function setupPipeline(tenantId: string, space = "marketing") {
  tenantIds.push(tenantId);
  const pipeline = await getDefaultPipeline(tenantId, space);
  const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
  return { pipeline, stages };
}

async function createQualifiedClient(tenantId: string, space: string) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space,
      companyName: `Cliente qualificado ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `qualificado-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createIncompleteClient(tenantId: string, space: string) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space,
      companyName: `Cliente incompleto ${randomUUID()}`,
      // personType/cpfCnpj/email/whatsapp de propósito ausentes.
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createDealAtStage(
  tenantId: string,
  space: string,
  stageId: string,
  stagePipelineId: string,
  category: string,
  overrides: {
    commercialDiagnosis?: CommercialDiagnosis | null;
    clientId?: string | null;
  } = {},
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space,
      title: `Deal teste transição ${randomUUID()}`,
      pipelineId: stagePipelineId,
      stageId,
      stage: category as never,
      commercialDiagnosis:
        overrides.commercialDiagnosis === undefined
          ? undefined
          : (overrides.commercialDiagnosis as never),
      clientId: overrides.clientId ?? null,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

afterEach(async () => {
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: dealIds } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  // Pipelines/etapas do getDefaultPipeline ficam (tenant sintético descartado,
  // sem custo real de manter) — limpar aqui evitaria só lixo cosmético.
  tenantIds.splice(0);
});

describe("concludeDiagnosis (PR 5, §7)", () => {
  it("1. Diagnóstico incompleto não entra em Qualificação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: null },
    );

    await expect(concludeDiagnosis(deal.id)).rejects.toThrow(
      /Diagnóstico comercial precisa estar concluído/,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnostico.id); // não moveu
  });

  it("2. Diagnóstico 11/11 entra em Qualificação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    const result = await concludeDiagnosis(deal.id);
    expect(result.moved).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(qualificacao.id);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(1);
  });
});

describe("concludeQualification (PR 5, §8)", () => {
  it("3. Client incompleto não entra em Negociação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const client = await createIncompleteClient(tenantId, "marketing");
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: client.id },
    );

    await expect(concludeQualification(deal.id)).rejects.toThrow(
      /cadastro incompleto/,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(qualificacao.id); // não moveu
  });

  it("3b. Deal sem Client vinculado não entra em Negociação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: null },
    );

    await expect(concludeQualification(deal.id)).rejects.toThrow(
      /cliente vinculado/,
    );
  });

  it("4. Client qualificado entra em Negociação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const negociacao = stages.get("negociacao")!;
    const client = await createQualifiedClient(tenantId, "marketing");
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: client.id },
    );

    const result = await concludeQualification(deal.id);
    expect(result.moved).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(negociacao.id);

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.qualification_completed" },
    });
    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0].metadata).toEqual({ clientId: client.id });
  });
});

describe("proteção contra bypass via DnD direto (moveDeal, §9 / revisão final #253 item 3)", () => {
  it("5. moveDeal direto (drag-and-drop) rejeita entrar em Qualificação MESMO com Diagnóstico 11/11 — só a ação dedicada pode fazer essa transição", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    await expect(moveDeal(deal.id, qualificacao.id, 0)).rejects.toThrow(
      /Concluir Diagnóstico/,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnostico.id); // não moveu, mesmo qualificando

    // A ação dedicada, com o MESMO Deal, continua funcionando normalmente.
    const result = await concludeDiagnosis(deal.id);
    expect(result.moved).toBe(true);
  });

  it("5b. moveDeal direto rejeita entrar em Negociação MESMO com Client qualificado — só a ação dedicada pode fazer essa transição, e nenhum evento qualification_completed nasce da tentativa", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const negociacao = stages.get("negociacao")!;
    const client = await createQualifiedClient(tenantId, "marketing");
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: client.id },
    );

    await expect(moveDeal(deal.id, negociacao.id, 0)).rejects.toThrow(
      /Concluir Qualificação/,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(qualificacao.id); // não moveu, mesmo qualificando

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.qualification_completed" },
    });
    expect(completedEvents).toHaveLength(0); // evento só nasce pela ação controlada

    // A ação dedicada, com o MESMO Deal, continua funcionando normalmente.
    const result = await concludeQualification(deal.id);
    expect(result.moved).toBe(true);
  });

  it("5d. reordenar dentro da MESMA coluna Qualificação continua permitido (não é uma transição de etapa)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const dealA = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
    );
    await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
    );

    await expect(
      moveDeal(dealA.id, qualificacao.id, 1),
    ).resolves.toBeUndefined();
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: dealA.id },
    });
    expect(after.stageId).toBe(qualificacao.id); // continua na mesma etapa
  });

  it("5e. reordenar dentro da MESMA coluna Negociação continua permitido (não é uma transição de etapa)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const negociacao = stages.get("negociacao")!;
    const dealA = await createDealAtStage(
      tenantId,
      "marketing",
      negociacao.id,
      negociacao.pipelineId,
      negociacao.category,
    );
    await createDealAtStage(
      tenantId,
      "marketing",
      negociacao.id,
      negociacao.pipelineId,
      negociacao.category,
    );

    await expect(moveDeal(dealA.id, negociacao.id, 1)).resolves.toBeUndefined();
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: dealA.id },
    });
    expect(after.stageId).toBe(negociacao.id); // continua na mesma etapa
  });

  it("5c. moveDeal continua funcionando normalmente entre etapas sem regra especial (ex.: Abordagem → Diagnóstico)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const abordagem = stages.get("abordagem")!;
    const diagnostico = stages.get("diagnostico")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      abordagem.id,
      abordagem.pipelineId,
      abordagem.category,
    );

    await expect(moveDeal(deal.id, diagnostico.id, 0)).resolves.toBeUndefined();
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(diagnostico.id);
  });

  it("6. concludeDiagnosis/concludeQualification de um tenant nunca resolvem etapa de outro tenant (cross-tenant)", async () => {
    const tenantA = `test-tenant-${randomUUID().slice(0, 8)}`;
    const tenantB = `test-tenant-${randomUUID().slice(0, 8)}`;
    const { stages: stagesA } = await setupPipeline(tenantA);
    const { stages: stagesB } = await setupPipeline(tenantB);
    // Pipelines distintas por tenant — os ids das etapas nunca coincidem.
    expect(stagesA.get("qualificacao")!.id).not.toBe(
      stagesB.get("qualificacao")!.id,
    );

    useTenant(tenantB);
    const dealB = await createDealAtStage(
      tenantB,
      "marketing",
      stagesB.get("diagnostico")!.id,
      stagesB.get("diagnostico")!.pipelineId,
      stagesB.get("diagnostico")!.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    // "Ataque": alguém tenta concluir o diagnóstico do Deal de B enquanto o
    // contexto de tenant (sessão) está em A.
    useTenant(tenantA);
    await expect(concludeDiagnosis(dealB.id)).rejects.toThrow(
      /Negócio não encontrado/,
    );

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: dealB.id },
    });
    expect(after.stageId).toBe(stagesB.get("diagnostico")!.id); // intocado
  });
});

describe("concorrência real (Promise.all contra Postgres, §10)", () => {
  it("7. 2 concludeDiagnosis concorrentes → só 1 transição efetiva, sem duplicar evento", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    const [r1, r2] = await Promise.all([
      concludeDiagnosis(deal.id),
      concludeDiagnosis(deal.id),
    ]);
    const movedCount = [r1, r2].filter((r) => r.moved).length;
    expect(movedCount).toBe(1);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(qualificacao.id);

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(1);
  });

  it("8. 2 concludeQualification concorrentes → só 1 transição efetiva, exatamente 1 evento qualification_completed", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const negociacao = stages.get("negociacao")!;
    const client = await createQualifiedClient(tenantId, "marketing");
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: client.id },
    );

    const [r1, r2] = await Promise.all([
      concludeQualification(deal.id),
      concludeQualification(deal.id),
    ]);
    const movedCount = [r1, r2].filter((r) => r.moved).length;
    expect(movedCount).toBe(1);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(negociacao.id);

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.qualification_completed" },
    });
    expect(completedEvents).toHaveLength(1);

    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });
});

describe("moveDeal — decide side effects só com estado FRESCO sob o lock (hotfix pós-#274, item 4/5)", () => {
  it("13. A pedia Y; B já moveu X→Y e commitou enquanto A esperava o MESMO lock: A vê reorder/no-op, nunca duplica deal.stage_changed nem mexe na janela de recuperação", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const renegociacao = stages.get("renegociacao")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
    );
    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        proposalRecoveryDeadline: new Date(Date.now() + 1000 * 60 * 60),
      },
    });

    // B (simulado): sai de renegociação de verdade pra Y — inclusive o
    // efeito colateral que o `moveDeal` real produziria (limpar a janela de
    // recuperação) — e SÓ ENTÃO libera o lock.
    const { release, isLocked, held } = holdDealLockAndWrite(
      tenantId,
      "marketing",
      deal.id,
      (tx) =>
        tx.deal.update({
          where: { id: deal.id },
          data: {
            stageId: propostaEnviada.id,
            pipelineId: propostaEnviada.pipelineId,
            stage: propostaEnviada.category as never,
            proposalRecoveryDeadline: null,
          },
        }),
    );
    await isLocked;

    // A pede o MESMO destino Y que B já alcançou — sua leitura pré-lock
    // (`moved.stageId`) ainda captura X (renegociação), porque a escrita de
    // B acima ainda não commitou (segue open, presa em `canRelease`).
    const pendingA = moveDeal(deal.id, propostaEnviada.id, 0);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await expect(pendingA).resolves.toBeUndefined(); // nunca lança — reorder válido

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(propostaEnviada.id);
    expect(after.proposalRecoveryDeadline).toBeNull(); // nunca reescrito por A

    // Nem B (SQL bruto acima) nem A logaram evento — o ponto central: A
    // especificamente NUNCA cria um 2º `deal.stage_changed` comparando o
    // snapshot pré-lock (`moved.stageId=renegociação`) contra o alvo pedido
    // (Y), que pareceria uma transição real mas sob o lock já é o estado
    // atual (`fresh.stageId === stageId pedido` → no-op).
    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(events).toHaveLength(0);
  });

  it("14. destinos DIFERENTES (B move X→Z de verdade; A pedia Y): conflito, falha fechado — nunca aplica a intenção de A sobre estado que já mudou", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const propostaEnviada = stages.get("proposta_enviada")!;
    const renegociacao = stages.get("renegociacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
    );

    // B (simulado): X → Z de verdade (renegociação), um destino DIFERENTE
    // do que A vai pedir.
    const { release, isLocked, held } = holdDealLockAndWrite(
      tenantId,
      "marketing",
      deal.id,
      (tx) =>
        tx.deal.update({
          where: { id: deal.id },
          data: {
            stageId: renegociacao.id,
            pipelineId: renegociacao.pipelineId,
            stage: renegociacao.category as never,
          },
        }),
    );
    await isLocked;

    // A pedia proposta_enviada (Y) — sua leitura pré-lock ainda captura X
    // (diagnóstico); precisa esperar o MESMO lock que B segura.
    const pendingA = moveDeal(deal.id, propostaEnviada.id, 0);
    const assertion = expect(pendingA).rejects.toThrow(ConflictError);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await assertion;

    // Estado de B preservado — a tentativa fracassada de A nunca aplicou
    // nada por cima (nem stageId, nem posição).
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(renegociacao.id);
  });
});

describe("resolução de slug escopada pela pipeline do Deal (revisão de PR)", () => {
  it("9. espaço com 2 pipelines ativas (mesmos slugs padrão): concludeDiagnosis funciona pro Deal em QUALQUER uma delas", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    // getDefaultPipeline cria a 1ª ("Prospecção"); createPipeline cria uma
    // 2ª ativa no mesmo espaço — createStage/createPipeline sempre semeia
    // os MESMOS 9 slugs padrão (PROSPECTION_STAGE_SEED), então "diagnostico"/
    // "qualificacao" agora existem em DUAS pipelines ativas simultâneas.
    const { stages: stagesA } = await setupPipeline(tenantId);
    const pipelineB = await createPipeline(tenantId, "marketing", {
      name: "Segunda pipeline",
    });
    const stagesB = new Map(pipelineB.stages.map((s) => [s.slug, s]));

    const dealA = await createDealAtStage(
      tenantId,
      "marketing",
      stagesA.get("diagnostico")!.id,
      stagesA.get("diagnostico")!.pipelineId,
      stagesA.get("diagnostico")!.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );
    const dealB = await createDealAtStage(
      tenantId,
      "marketing",
      stagesB.get("diagnostico")!.id,
      stagesB.get("diagnostico")!.pipelineId,
      stagesB.get("diagnostico")!.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    const resultA = await concludeDiagnosis(dealA.id);
    const resultB = await concludeDiagnosis(dealB.id);
    expect(resultA.moved).toBe(true);
    expect(resultB.moved).toBe(true);

    const afterA = await prisma.deal.findUniqueOrThrow({
      where: { id: dealA.id },
    });
    const afterB = await prisma.deal.findUniqueOrThrow({
      where: { id: dealB.id },
    });
    expect(afterA.stageId).toBe(stagesA.get("qualificacao")!.id);
    expect(afterB.stageId).toBe(stagesB.get("qualificacao")!.id);
    expect(afterA.stageId).not.toBe(afterB.stageId); // pipelines distintas, ids distintos
  });

  it("10. Diagnóstico DESATIVADO depois que o Deal já estava nele: concludeDiagnosis continua funcionando (achado do revisor automático, PR #257)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    // Admin desativa a etapa DEPOIS que o Deal já está nela.
    await updateStage(tenantId, "marketing", diagnostico.id, {
      active: false,
    });

    const result = await concludeDiagnosis(deal.id);
    expect(result.moved).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(qualificacao.id);
  });

  it("11. Qualificação DESATIVADA depois que o Deal já estava nela: concludeQualification continua funcionando (achado do revisor automático, PR #257)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const qualificacao = stages.get("qualificacao")!;
    const negociacao = stages.get("negociacao")!;
    const client = await createQualifiedClient(tenantId, "marketing");
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      qualificacao.id,
      qualificacao.pipelineId,
      qualificacao.category,
      { clientId: client.id },
    );

    await updateStage(tenantId, "marketing", qualificacao.id, {
      active: false,
    });

    const result = await concludeQualification(deal.id);
    expect(result.moved).toBe(true);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(negociacao.id);
  });

  it("12. Qualificação (DESTINO) desativada: concludeDiagnosis continua exigindo destino ativo — não regride o comportamento normal", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const { stages } = await setupPipeline(tenantId);
    const diagnostico = stages.get("diagnostico")!;
    const qualificacao = stages.get("qualificacao")!;
    const deal = await createDealAtStage(
      tenantId,
      "marketing",
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
      { commercialDiagnosis: COMPLETE_DIAGNOSIS },
    );

    await updateStage(tenantId, "marketing", qualificacao.id, {
      active: false,
    });

    await expect(concludeDiagnosis(deal.id)).rejects.toThrow(
      /não encontradas na pipeline/,
    );
  });
});
