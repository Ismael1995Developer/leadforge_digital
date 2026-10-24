/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre a migration `20260831135730_crm_prospeccao_aquisicao_digital`
 * (Comercial → Prospecção, Renegociação preservando id, Qualificação/
 * Negociação novas, Aquisição Digital) — executa o ARQUIVO .sql real (não
 * uma reimplementação da lógica), contra um tenant sintético que simula o
 * estado "ainda não migrado", pra provar que o que está no repositório
 * realmente funciona, e que roda 2x sem duplicar/quebrar (idempotência
 * exigida pelo checklist do PR).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.prospeccao-migration.integration
 */

import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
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
// createDeal (testado só no caso 15) resolve tenantId via
// getCurrentTenantId() internamente, sem aceitar override explícito —
// mockado aqui pra apontar pro tenant sintético do teste, nunca pro
// "leadforge" real (evita qualquer chance de tocar o pipeline
// Prospecção de verdade que já existe nesse dev DB).
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return { ...actual, getCurrentTenantId: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getDefaultPipeline } from "./repository";

const MIGRATION_SQL = readFileSync(
  join(
    process.cwd(),
    "Back_end/database/migrations/20260831135730_crm_prospeccao_aquisicao_digital/migration.sql",
  ),
  "utf8",
);

async function runMigration(): Promise<void> {
  const statements = MIGRATION_SQL.split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await prisma.$executeRawUnsafe(stmt);
  }
}

const createdTenantIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

/** Simula o estado PRÉ-migration de um tenant: pipeline "Comercial" (9
 *  etapas — as 7 originais + Checkout iniciado/Teste 7 dias, exatamente
 *  como a migration de 12/08 deixou em produção) num tenant isolado só
 *  deste teste, pra rodar a migration real contra ele sem tocar dado de
 *  nenhum outro teste rodando em paralelo. */
async function createPreMigrationTenant(space = "marketing") {
  const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
  createdTenantIds.push(tenantId);
  const pipeline = await prisma.pipeline.create({
    data: { tenantId, space, name: "Comercial", isDefault: true, order: 0 },
  });
  const seed: {
    name: string;
    slug: string;
    color: string;
    category: string;
    order: number;
    isInitial?: boolean;
  }[] = [
    {
      name: "Novo Lead",
      slug: "novo_lead",
      color: "#f97316",
      category: "NEW_LEAD",
      order: 0,
      isInitial: true,
    },
    {
      name: "Contato",
      slug: "contato",
      color: "#38bdf8",
      category: "CONTACTED",
      order: 1,
    },
    {
      name: "Diagnóstico",
      slug: "diagnostico",
      color: "#a78bfa",
      category: "DIAGNOSIS",
      order: 2,
    },
    {
      name: "Proposta Enviada",
      slug: "proposta_enviada",
      color: "#fbbf24",
      category: "PROPOSAL_SENT",
      order: 3,
    },
    {
      name: "Negociação",
      slug: "negociacao",
      color: "#fb923c",
      category: "NEGOTIATION",
      order: 4,
    },
    {
      name: "Fechado",
      slug: "fechado",
      color: "#34d399",
      category: "WON",
      order: 5,
    },
    {
      name: "Perdido",
      slug: "perdido",
      color: "#f87171",
      category: "LOST",
      order: 6,
    },
    {
      name: "Checkout iniciado",
      slug: "checkout_iniciado",
      color: "#fb7185",
      category: "NEGOTIATION",
      order: 7,
    },
    {
      name: "Teste 7 dias",
      slug: "teste_7_dias",
      color: "#22d3ee",
      category: "NEGOTIATION",
      order: 8,
    },
  ];
  const stages: Record<string, { id: string }> = {};
  for (const s of seed) {
    const created = await prisma.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: s.name,
        slug: s.slug,
        color: s.color,
        category: s.category as never,
        order: s.order,
        isInitial: s.isInitial ?? false,
      },
    });
    stages[s.slug] = { id: created.id };
  }
  return { tenantId, space, pipeline, stages };
}

async function createTestClient(tenantId: string, space: string) {
  const client = await prisma.client.create({
    data: { tenantId, space, companyName: `Cliente teste ${randomUUID()}` },
  });
  createdClientIds.push(client.id);
  return client;
}

async function cleanupTenant(tenantId: string) {
  await prisma.deal.deleteMany({ where: { tenantId } });
  await prisma.client.deleteMany({ where: { tenantId } });
  await prisma.pipelineStage.deleteMany({ where: { pipeline: { tenantId } } });
  await prisma.pipeline.deleteMany({ where: { tenantId } });
}

afterEach(async () => {
  const tenantIds = createdTenantIds.splice(0);
  for (const tenantId of tenantIds) {
    await cleanupTenant(tenantId);
  }
  createdClientIds.splice(0);
  createdDealIds.splice(0);
  vi.restoreAllMocks();
});

describe("migration 20260831135730 — Comercial → Prospecção + Aquisição Digital", () => {
  it("1+3+4+5+6. renomeia Pipeline, cria Qualificação/Negociação novas, reordena as 9 etapas na sequência final", async () => {
    const { tenantId, pipeline } = await createPreMigrationTenant();
    await runMigration();

    const prospeccao = await prisma.pipeline.findUniqueOrThrow({
      where: { id: pipeline.id },
    });
    expect(prospeccao.name).toBe("Prospecção");
    expect(prospeccao.id).toBe(pipeline.id); // mesmo id — nunca recria

    const stages = await prisma.pipelineStage.findMany({
      where: { pipelineId: pipeline.id },
      orderBy: { order: "asc" },
    });
    expect(stages.map((s) => [s.name, s.category, s.order])).toEqual([
      ["Novo Lead", "NEW_LEAD", 0],
      ["Abordagem", "CONTACTED", 1],
      ["Diagnóstico", "DIAGNOSIS", 2],
      ["Qualificação", "DIAGNOSIS", 3],
      ["Negociação", "NEGOTIATION", 4],
      ["Proposta Enviada", "PROPOSAL_SENT", 5],
      ["Renegociação", "NEGOTIATION", 6],
      ["Fechado", "WON", 7],
      ["Perdido", "LOST", 8],
    ]);
    expect(stages.filter((s) => s.isInitial)).toHaveLength(1);
    expect(stages.find((s) => s.isInitial)?.name).toBe("Novo Lead");
    void tenantId;
  });

  it("2. 'Negociação' atual vira 'Renegociação' preservando o MESMO PipelineStage.id", async () => {
    const { pipeline, stages } = await createPreMigrationTenant();
    const originalNegotiationId = stages["negociacao"].id;

    await runMigration();

    const renamed = await prisma.pipelineStage.findUniqueOrThrow({
      where: { id: originalNegotiationId },
    });
    expect(renamed.name).toBe("Renegociação");
    expect(renamed.slug).toBe("renegociacao");
    expect(renamed.category).toBe("NEGOTIATION");
    expect(renamed.pipelineId).toBe(pipeline.id);

    // A "Negociação" nova é uma linha DIFERENTE, sem histórico.
    const newNegotiation = await prisma.pipelineStage.findFirst({
      where: { pipelineId: pipeline.id, slug: "negociacao" },
    });
    expect(newNegotiation?.id).not.toBe(originalNegotiationId);
  });

  it("7+9. migration idempotente — rodar 2x não duplica nem falha", async () => {
    const { pipeline } = await createPreMigrationTenant();
    await runMigration();
    await expect(runMigration()).resolves.toBeUndefined();

    const stages = await prisma.pipelineStage.findMany({
      where: { pipelineId: pipeline.id },
    });
    expect(stages).toHaveLength(9); // nunca duplicou Qualificação/Negociação

    const pipelines = await prisma.pipeline.findMany({
      where: { id: pipeline.id },
    });
    expect(pipelines).toHaveLength(1);
  });

  it("8. outro Space (solar) não é alterado", async () => {
    const { tenantId } = await createPreMigrationTenant("marketing");
    const solar = await createPreMigrationTenant("solar");
    createdTenantIds.push(solar.tenantId);

    await runMigration();

    const solarPipeline = await prisma.pipeline.findUniqueOrThrow({
      where: { id: solar.pipeline.id },
    });
    expect(solarPipeline.name).toBe("Comercial"); // NUNCA renomeado

    const solarStages = await prisma.pipelineStage.findMany({
      where: { pipelineId: solar.pipeline.id },
    });
    expect(solarStages).toHaveLength(9); // as 9 originais, sem Qualificação/Renegociação novas
    expect(solarStages.some((s) => s.name === "Qualificação")).toBe(false);
    expect(solarStages.some((s) => s.name === "Renegociação")).toBe(false);
    void tenantId;
  });

  it("9b. dois tenants distintos são migrados independentemente, sem tenantId fixo na migration", async () => {
    const tenantA = await createPreMigrationTenant();
    const tenantB = await createPreMigrationTenant();

    await runMigration();

    for (const t of [tenantA, tenantB]) {
      const p = await prisma.pipeline.findUniqueOrThrow({
        where: { id: t.pipeline.id },
      });
      expect(p.name).toBe("Prospecção");
      const aquisicao = await prisma.pipeline.findFirst({
        where: {
          tenantId: t.tenantId,
          space: t.space,
          name: "Aquisição Digital",
        },
      });
      expect(aquisicao).not.toBeNull();
    }
  });

  it("14 (regressão CI). runMigration não quebra quando outro tenant já chegou em 'Prospecção' pelo caminho moderno (getDefaultPipeline)", async () => {
    // Reproduz o que a suíte inteira expõe (achado só em CI, DB fresca):
    // getDefaultPipeline já semeia Qualificação/Negociação/Renegociação com
    // id do Prisma (não o md5 determinístico desta migration) pra qualquer
    // tenant novo. Sem a guarda NOT EXISTS do passo 4, o INSERT quebrava no
    // unique (pipelineId, slug) contra essa linha de id diferente.
    const modernTenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    createdTenantIds.push(modernTenantId);
    const modernPipeline = await getDefaultPipeline(
      modernTenantId,
      "marketing",
    );
    const modernStageIdsBefore = modernPipeline.stages.map((s) => s.id).sort();

    const legacy = await createPreMigrationTenant();

    await expect(runMigration()).resolves.toBeUndefined();

    const modernStagesAfter = await prisma.pipelineStage.findMany({
      where: { pipelineId: modernPipeline.id },
    });
    expect(modernStagesAfter).toHaveLength(9); // nada duplicado
    expect(modernStagesAfter.map((s) => s.id).sort()).toEqual(
      modernStageIdsBefore,
    ); // nenhum id trocado

    const legacyStages = await prisma.pipelineStage.findMany({
      where: { pipelineId: legacy.pipeline.id },
      orderBy: { order: "asc" },
    });
    expect(legacyStages.map((s) => s.name)).toEqual([
      "Novo Lead",
      "Abordagem",
      "Diagnóstico",
      "Qualificação",
      "Negociação",
      "Proposta Enviada",
      "Renegociação",
      "Fechado",
      "Perdido",
    ]); // tenant legado continua migrando normalmente
  });

  it("10. Deal histórico preserva id/stageId/position/wonAt/lostAt através da migration", async () => {
    const { tenantId, space, stages } = await createPreMigrationTenant();
    const client = await createTestClient(tenantId, space);
    const wonAt = new Date();
    const deal = await prisma.deal.create({
      data: {
        tenantId,
        space,
        title: "Deal histórico",
        clientId: client.id,
        stage: "WON",
        stageId: stages["fechado"].id,
        pipelineId: (
          await prisma.pipelineStage.findUniqueOrThrow({
            where: { id: stages["fechado"].id },
          })
        ).pipelineId,
        position: 3,
        wonAt,
      },
    });
    createdDealIds.push(deal.id);

    await runMigration();

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.id).toBe(deal.id);
    expect(after.stageId).toBe(stages["fechado"].id);
    expect(after.stage).toBe("WON");
    expect(after.position).toBe(3);
    expect(after.wonAt?.getTime()).toBe(wonAt.getTime());
  });

  it("11. Deal em 'Teste 7 dias' preserva stageId mas passa a ter pipelineId de Aquisição Digital", async () => {
    const { tenantId, space, pipeline, stages } =
      await createPreMigrationTenant();
    const client = await createTestClient(tenantId, space);
    const deal = await prisma.deal.create({
      data: {
        tenantId,
        space,
        title: "Trial",
        clientId: client.id,
        stage: "NEGOTIATION",
        stageId: stages["teste_7_dias"].id,
        pipelineId: pipeline.id, // ainda Comercial, pré-migration
      },
    });
    createdDealIds.push(deal.id);

    await runMigration();

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.stageId).toBe(stages["teste_7_dias"].id); // nunca muda

    const aquisicaoDigital = await prisma.pipeline.findFirstOrThrow({
      where: { tenantId, space, name: "Aquisição Digital" },
    });
    expect(after.pipelineId).toBe(aquisicaoDigital.id);
    expect(after.pipelineId).not.toBe(pipeline.id);

    const stageRow = await prisma.pipelineStage.findUniqueOrThrow({
      where: { id: stages["teste_7_dias"].id },
    });
    expect(stageRow.pipelineId).toBe(aquisicaoDigital.id);
  });

  it("Checkout iniciado também é movida (mesmo sem Deal — etapa órfã hoje)", async () => {
    const { tenantId, space, pipeline, stages } =
      await createPreMigrationTenant();
    await runMigration();

    const aquisicaoDigital = await prisma.pipeline.findFirstOrThrow({
      where: { tenantId, space, name: "Aquisição Digital" },
    });
    const checkoutStage = await prisma.pipelineStage.findUniqueOrThrow({
      where: { id: stages["checkout_iniciado"].id },
    });
    expect(checkoutStage.pipelineId).toBe(aquisicaoDigital.id);
    expect(checkoutStage.pipelineId).not.toBe(pipeline.id);
  });

  it("13. banco/Space novo (sem pipeline prévio) recebe Prospecção com as 9 etapas certas via getDefaultPipeline", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    createdTenantIds.push(tenantId);

    const pipeline = await getDefaultPipeline(tenantId, "marketing");
    expect(pipeline.name).toBe("Prospecção");
    expect(pipeline.stages.map((s) => [s.name, s.category, s.order])).toEqual([
      ["Novo Lead", "NEW_LEAD", 0],
      ["Abordagem", "CONTACTED", 1],
      ["Diagnóstico", "DIAGNOSIS", 2],
      ["Qualificação", "DIAGNOSIS", 3],
      ["Negociação", "NEGOTIATION", 4],
      ["Proposta Enviada", "PROPOSAL_SENT", 5],
      ["Renegociação", "NEGOTIATION", 6],
      ["Fechado", "WON", 7],
      ["Perdido", "LOST", 8],
    ]);
    expect(pipeline.stages.filter((s) => s.isInitial)).toHaveLength(1);
  });

  it("15. Qualificação/Negociação/Renegociação carregam a categoria certa pro Deal (dashboard/radar continuam classificando pela categoria, não pelo nome)", async () => {
    const { createDeal } = await import("../repository");
    const { tenantId, space, pipeline } = await createPreMigrationTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantId);
    await runMigration();
    const client = await createTestClient(tenantId, space);

    const stages = await prisma.pipelineStage.findMany({
      where: { pipelineId: pipeline.id },
    });
    const qualificacao = stages.find((s) => s.name === "Qualificação")!;
    const renegociacao = stages.find((s) => s.name === "Renegociação")!;

    const dealQualificacao = await createDeal(
      {
        title: "Deal em Qualificação",
        clientId: client.id,
        pipelineId: pipeline.id,
        stageId: qualificacao.id,
      },
      undefined,
      "marketing",
    );
    createdDealIds.push(dealQualificacao.id);
    expect(dealQualificacao.stage).toBe("DIAGNOSIS");

    const dealRenegociacao = await createDeal(
      {
        title: "Deal em Renegociação",
        clientId: client.id,
        pipelineId: pipeline.id,
        stageId: renegociacao.id,
      },
      undefined,
      "marketing",
    );
    createdDealIds.push(dealRenegociacao.id);
    expect(dealRenegociacao.stage).toBe("NEGOTIATION");
  });
});
