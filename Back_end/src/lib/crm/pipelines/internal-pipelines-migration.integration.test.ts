/**
 * Feature-018.1 — migration `20261114120000_crm_saas_gestao_erp_juridico`.
 *
 * Executa o ARQUIVO .sql real (não uma reimplementação) contra um tenant
 * sintético que só tem a "Prospecção" padrão do espaço `marketing`, como a
 * produção. Prova: as duas pipelines e as etapas nascem; rodar de novo não
 * duplica; pipelines e negócios existentes não mudam; um negócio por
 * organização SaaS (índice parcial); negócios comuns sem organização seguem
 * livres.
 */

import "reflect-metadata";
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";
requireTestDatabaseUrl();
import { prisma } from "@backend/lib/prisma";

const MIGRATION = join(
  process.cwd(),
  "Back_end/database/migrations/20261114120000_crm_saas_gestao_erp_juridico/migration.sql",
);

/** Statements de dados (a partir do passo 2): a coluna já foi aplicada pelo `migrate deploy`. */
function dataStatements(): string[] {
  const sql = readFileSync(MIGRATION, "utf8");
  const dados = sql.slice(sql.indexOf("-- 2) Pipelines"));
  return dados
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Roda o texto real da migration, restrito ao tenant sintético. O SQL de
 * produção varre todos os tenants; aqui o filtro extra evita a corrida com
 * outras suítes que criam e apagam "Prospecção" no mesmo espaço.
 */
async function aplicarMigration(tenantId: string) {
  for (const stmt of dataStatements()) {
    await prisma.$executeRawUnsafe(
      stmt.replaceAll(
        'p."isDefault" = true',
        `p."isDefault" = true AND p."tenantId" = '${tenantId}'`,
      ),
    );
  }
}

const tenants: string[] = [];
const orgs: string[] = [];

async function tenantComProspeccao() {
  const tenantId = `t-${randomUUID()}`;
  tenants.push(tenantId);
  const prosp = await prisma.pipeline.create({
    data: {
      tenantId,
      space: "marketing",
      name: "Prospecção",
      isDefault: true,
      order: 0,
      stages: {
        create: [
          {
            name: "Novo Lead",
            slug: "novo-lead",
            category: "NEW_LEAD",
            isInitial: true,
          },
        ],
      },
    },
  });
  return { tenantId, prosp };
}

afterEach(async () => {
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.pipeline.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgs } } });
  tenants.length = 0;
  orgs.length = 0;
});

describe("migration CRM SaaS Gestão / ERP Jurídico", () => {
  it("cria as duas pipelines com as etapas e o seletor passa a listá-las", async () => {
    const { tenantId } = await tenantComProspeccao();
    await aplicarMigration(tenantId);

    const pipes = await prisma.pipeline.findMany({
      where: { tenantId, space: "marketing" },
      orderBy: { order: "asc" },
      include: { stages: { orderBy: { order: "asc" } } },
    });
    expect(pipes.map((p) => p.name)).toEqual([
      "Prospecção",
      "SaaS Gestão",
      "ERP Jurídico",
    ]);
    const saas = pipes[1]!;
    const erp = pipes[2]!;
    expect(saas.isDefault).toBe(false);
    expect(erp.isDefault).toBe(false);
    expect(saas.stages.map((s) => s.slug)).toEqual([
      "saas_cadastro",
      "saas_free_ativo",
      "saas_plus",
      "saas_premium",
      "saas_em_risco",
      "saas_cancelada",
    ]);
    expect(erp.stages.map((s) => s.slug)).toEqual([
      "erpj_novo_lead",
      "erpj_contato",
      "erpj_demonstracao",
      "erpj_proposta",
      "erpj_negociacao",
      "erpj_fechado",
      "erpj_perdido",
    ]);
    // Exatamente uma etapa inicial por pipeline, e é a primeira.
    for (const p of [saas, erp]) {
      expect(p.stages.filter((s) => s.isInitial)).toHaveLength(1);
      expect(p.stages[0]!.isInitial).toBe(true);
    }
    expect(saas.stages.at(-1)!.category).toBe("LOST");
    expect(erp.stages.at(-1)!.category).toBe("LOST");
  });

  it("é idempotente: rodar de novo não duplica pipeline nem etapa", async () => {
    const { tenantId } = await tenantComProspeccao();
    await aplicarMigration(tenantId);
    await aplicarMigration(tenantId);

    expect(
      await prisma.pipeline.count({ where: { tenantId, space: "marketing" } }),
    ).toBe(3);
    expect(
      await prisma.pipelineStage.count({
        where: { pipeline: { tenantId } },
      }),
    ).toBe(1 + 6 + 7);
  });

  it("não toca a Prospecção existente nem pipelines de outro espaço/tenant", async () => {
    const { tenantId, prosp } = await tenantComProspeccao();
    const outro = await prisma.pipeline.create({
      data: {
        tenantId,
        space: "myfamily",
        name: "Prospecção",
        isDefault: true,
      },
    });
    await aplicarMigration(tenantId);

    const depois = await prisma.pipeline.findUniqueOrThrow({
      where: { id: prosp.id },
    });
    expect(depois.updatedAt.getTime()).toBe(prosp.updatedAt.getTime());
    expect(await prisma.pipeline.count({ where: { id: outro.id } })).toBe(1);
    // Nada criado fora do espaço `marketing`.
    expect(
      await prisma.pipeline.count({ where: { tenantId, space: "myfamily" } }),
    ).toBe(1);
  });

  it("tenant sem Prospecção padrão não recebe nada (a 018.2 as garante por código)", async () => {
    const tenantId = `t-${randomUUID()}`;
    tenants.push(tenantId);
    await aplicarMigration(tenantId);
    expect(await prisma.pipeline.count({ where: { tenantId } })).toBe(0);
  });
});

describe("Deal.saasOrganizationId", () => {
  const novoDeal = (tenantId: string, extra: object = {}) =>
    prisma.deal.create({
      data: { tenantId, space: "marketing", title: "Negócio", ...extra },
    });

  it("negócios comuns (sem organização) continuam livres, quantos forem", async () => {
    const tenantId = `t-${randomUUID()}`;
    tenants.push(tenantId);
    await novoDeal(tenantId);
    await novoDeal(tenantId);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(2);
  });

  it("no máximo um negócio por organização no mesmo tenant e espaço", async () => {
    const tenantId = `t-${randomUUID()}`;
    tenants.push(tenantId);
    const org = await prisma.saasOrganization.create({
      data: { name: "Org A" },
    });
    orgs.push(org.id);

    await novoDeal(tenantId, { saasOrganizationId: org.id });
    await expect(
      novoDeal(tenantId, { saasOrganizationId: org.id }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("a mesma organização pode ter negócio em outro tenant; organização inexistente é recusada", async () => {
    const t1 = `t-${randomUUID()}`;
    const t2 = `t-${randomUUID()}`;
    tenants.push(t1, t2);
    const org = await prisma.saasOrganization.create({
      data: { name: "Org B" },
    });
    orgs.push(org.id);

    await novoDeal(t1, { saasOrganizationId: org.id });
    await expect(
      novoDeal(t2, { saasOrganizationId: org.id }),
    ).resolves.toBeTruthy();
    await expect(
      novoDeal(t1, { saasOrganizationId: "nao-existe" }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});
