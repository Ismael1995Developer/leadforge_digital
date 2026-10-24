/**
 * Margem por cliente e plano (PR 4D.3) contra o Postgres de teste. Cada teste
 * usa um tenant ISOLADO (`t-4d3-…`). Nenhuma chamada à Bolten; relógio e fuso
 * injetados. O custo Bolten vem do 4D.2 (fechamento/conciliação reais).
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  closeBoltenCompetence,
  reconcileBoltenCompetence,
} from "./bolten-cost-accrual-repository";
import { getBoltenMarginReport } from "./bolten-margin-repository";
import { PLAN_UNKNOWN_KEY } from "./bolten-margin";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TZ = "America/Sao_Paulo";
const SPACE = "marketing";
const COMPETENCE = "2026-10";
const NOW = new Date("2026-11-01T12:00:00Z");
const DUE = new Date("2026-10-15T00:00:00Z");
const tenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  const where = { tenantId: { in: tenants } };
  await prisma.boltenProjectAction.deleteMany({ where });
  await prisma.clientIntegrationLinkEvent.deleteMany({ where });
  await prisma.externalAddonCostAccrual.deleteMany({ where });
  await prisma.commercialFlowEvent.deleteMany({ where });
  await prisma.clientFeatureEntitlement.deleteMany({ where });
  await prisma.contractedService.deleteMany({ where });
  await prisma.contract.deleteMany({ where });
  await prisma.clientIntegration.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.proposalVersion.deleteMany({ where });
  await prisma.proposal.deleteMany({ where });
  await prisma.tool.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.externalAddon.deleteMany({ where });
  tenants.length = 0;
});

function novoTenant(): string {
  const tenantId = `t-4d3-${randomUUID()}`;
  tenants.push(tenantId);
  return tenantId;
}

const scopeOf = (tenantId: string, space = SPACE) => ({ tenantId, space });

async function aiAddon(tenantId: string, space = SPACE) {
  return prisma.externalAddon.create({
    data: {
      tenantId,
      space,
      internalName: "bolten.ai_agent",
      commercialName: "Agente de IA",
      slug: `bolten-ai-${randomUUID()}`,
      provider: "BOLTEN",
      featureKey: "bolten.ai_agent",
      active: false,
      costAmount: 60,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_CLIENT_MONTHLY",
      targetMarginPercent: 30,
      suggestedPrice: 100,
    },
  });
}

/** Cliente com contrato, vínculo Bolten anterior ao mês e o add-on vigente. */
async function clienteBolten(
  tenantId: string,
  addon: { id: string; featureKey: string },
  space = SPACE,
) {
  const client = await prisma.client.create({
    data: { tenantId, space, companyName: `Cliente ${randomUUID()}` },
  });
  const integration = await prisma.clientIntegration.create({
    data: {
      tenantId,
      space,
      clientId: client.id,
      platform: "BOLTEN",
      externalId: `proj-${randomUUID()}`,
      status: "CONNECTED",
    },
  });
  await prisma.clientIntegration.update({
    where: { id: integration.id },
    data: { createdAt: new Date("2026-08-01T12:00:00Z") },
  });
  const contract = await prisma.contract.create({
    data: {
      tenantId,
      space,
      clientId: client.id,
      title: "Contrato",
      duration: "MONTHLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2027-08-01T12:00:00Z"),
      content: "Contrato de teste",
      status: "SIGNED",
    },
  });
  await prisma.clientFeatureEntitlement.create({
    data: {
      tenantId,
      space,
      clientId: client.id,
      externalAddonId: addon.id,
      featureKey: addon.featureKey,
      sourceType: "SERVICE",
      sourceId: randomUUID(),
      contractId: contract.id,
      quantity: 1,
      active: true,
      startedAt: new Date("2026-08-01T12:00:00Z"),
      attributedMonthlyPrice: 100,
    },
  });
  return { client, contract };
}

async function plainClient(tenantId: string, space = SPACE) {
  return prisma.client.create({
    data: { tenantId, space, companyName: `Cliente ${randomUUID()}` },
  });
}

async function invoice(
  tenantId: string,
  data: {
    clientId: string | null;
    type?: "RECEIVABLE" | "PAYABLE";
    amount: number;
    status?: "PENDING" | "PAID" | "CANCELLED";
    paidAmount?: number | null;
    dueDate?: Date;
    space?: string;
    deletedAt?: Date | null;
    proposalId?: string | null;
    contractId?: string | null;
    toolId?: string | null;
    category?: string | null;
    confidential?: boolean | null;
  },
) {
  return prisma.invoice.create({
    data: {
      tenantId,
      space: data.space ?? SPACE,
      clientId: data.clientId,
      type: data.type ?? "RECEIVABLE",
      description: "Lançamento de teste",
      amount: data.amount,
      status: data.status ?? "PENDING",
      paidAmount: data.paidAmount ?? null,
      dueDate: data.dueDate ?? DUE,
      deletedAt: data.deletedAt ?? null,
      proposalId: data.proposalId ?? null,
      contractId: data.contractId ?? null,
      toolId: data.toolId ?? null,
      category: data.category ?? null,
      confidential: data.confidential ?? null,
    },
  });
}

const report = (
  tenantId: string,
  filters: Parameters<typeof getBoltenMarginReport>[2] = {},
  space = SPACE,
  competence: string | null = COMPETENCE,
  now = NOW,
) =>
  getBoltenMarginReport(scopeOf(tenantId, space), competence, filters, {
    now,
    timeZone: TZ,
  });

const close = (tenantId: string) =>
  closeBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
    now: NOW,
    timeZone: TZ,
  });

async function payRealBill(tenantId: string, amount: number) {
  const bill = await prisma.invoice.findFirstOrThrow({
    where: { tenantId, type: "PAYABLE", category: "Repasse Bolten" },
  });
  await prisma.invoice.update({
    where: { id: bill.id },
    data: {
      amount,
      paidAmount: amount,
      status: "PAID",
      paidAt: new Date("2026-11-12T15:00:00Z"),
    },
  });
}

describe("receita", () => {
  it("fechado: usa as faturas válidas; paga, pendente e parcial; cancelada, excluída e outro mês ficam fora", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);

    await invoice(tenantId, {
      clientId: client.id,
      amount: 300,
      status: "PAID",
    });
    await invoice(tenantId, { clientId: client.id, amount: 100 });
    await invoice(tenantId, {
      clientId: client.id,
      amount: 200,
      paidAmount: 50,
    });
    await invoice(tenantId, {
      clientId: client.id,
      amount: 500,
      status: "CANCELLED",
    });
    await invoice(tenantId, {
      clientId: client.id,
      amount: 700,
      deletedAt: new Date(),
    });
    await invoice(tenantId, {
      clientId: client.id,
      amount: 1000,
      dueDate: new Date("2026-11-05T00:00:00Z"),
    });

    const result = await report(tenantId);
    expect(result.status).toBe("FECHADO");
    const row = result.rows[0];
    // Prevista = 300 + 100 + 200; realizada = 300 (PAID sem paidAmount) + 50.
    expect(row.revenueExpected).toBe(600);
    expect(row.revenueRealized).toBe(350);
    expect(row.boltenForecast).toBe(60);
    expect(row.boltenReal).toBeNull();
    expect(row.marginEstimated).toBe(540);
    expect(row.marginEstimatedPct).toBe(90);
    // Nunca chama a estimativa de margem real.
    expect(row.marginRealized).toBeNull();
    expect(result.totals.marginRealized).toBeNull();
  });

  it("conciliado: margem realizada = recebido − Bolten real − outros pagos", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);
    await payRealBill(tenantId, 80);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });

    await invoice(tenantId, {
      clientId: client.id,
      amount: 400,
      status: "PAID",
    });
    await invoice(tenantId, { clientId: client.id, amount: 200 });
    await invoice(tenantId, {
      clientId: client.id,
      type: "PAYABLE",
      amount: 50,
      status: "PAID",
    });

    const result = await report(tenantId);
    expect(result.status).toBe("CONCILIADO");
    const row = result.rows[0];
    expect(row.boltenForecast).toBe(60);
    expect(row.boltenReal).toBe(80);
    expect(row.otherCostsExpected).toBe(50);
    expect(row.marginEstimated).toBe(600 - 60 - 50);
    expect(row.marginRealized).toBe(400 - 80 - 50);
    expect(row.marginRealizedPct).toBe(Math.round((270 / 400) * 1000) / 10);
    expect(result.totals.marginRealized).toBe(270);
  });

  it("cliente com custo e sem fatura: receita não apurada; receita zero não divide", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const semFatura = await clienteBolten(tenantId, addon);
    const zerada = await clienteBolten(tenantId, addon);
    await close(tenantId);
    await invoice(tenantId, { clientId: zerada.client.id, amount: 0 });

    const result = await report(tenantId);
    const a = result.rows.find((r) => r.clientId === semFatura.client.id)!;
    const b = result.rows.find((r) => r.clientId === zerada.client.id)!;
    expect(a.revenueApurada).toBe(false);
    expect(a.revenueExpected).toBeNull();
    expect(a.marginEstimated).toBeNull();
    expect(b.revenueApurada).toBe(true);
    expect(b.revenueExpected).toBe(0);
    expect(b.marginEstimated).toBe(-60);
    expect(b.marginEstimatedPct).toBeNull();
    expect(result.totals.clientsWithoutRevenue).toBe(1);
    // O custo sem receita conta no total (é prejuízo de fato).
    expect(result.totals.boltenForecast).toBe(120);
  });
});

describe("outros custos", () => {
  it("só PAYABLE com cliente explícito; geral, folha, confidencial, cancelada e Repasse ficam fora", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);
    await invoice(tenantId, {
      clientId: client.id,
      amount: 1000,
      status: "PAID",
    });

    await invoice(tenantId, {
      clientId: client.id,
      type: "PAYABLE",
      amount: 120,
      status: "PAID",
    });
    // Sem vínculo com o cliente (aluguel, ferramentas gerais).
    await invoice(tenantId, { clientId: null, type: "PAYABLE", amount: 5000 });
    await invoice(tenantId, {
      clientId: client.id,
      type: "PAYABLE",
      amount: 300,
      status: "CANCELLED",
    });
    await invoice(tenantId, {
      clientId: client.id,
      type: "PAYABLE",
      amount: 400,
      confidential: true,
    });
    await invoice(tenantId, {
      clientId: client.id,
      type: "PAYABLE",
      amount: 77,
      category: "Repasse Bolten",
    });

    const row = (await report(tenantId)).rows[0];
    expect(row.otherCostsExpected).toBe(120);
    expect(row.otherCostsRealized).toBe(120);
    // O "Repasse Bolten" da própria apuração não entra duas vezes.
    expect(row.marginEstimated).toBe(1000 - 60 - 120);
  });
});

describe("plano", () => {
  it("usa o item congelado na proposta aceita, não o catálogo atual", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId,
        space: SPACE,
        clientId: client.id,
        title: "Proposta",
        items: [
          { kind: "service", refId: "svc-1", name: "Nome ATUAL", price: 1 },
        ],
        acceptedVersion: 1,
      },
    });
    await prisma.proposalVersion.create({
      data: {
        tenantId,
        proposalId: proposal.id,
        version: 1,
        snapshot: {
          items: [
            { kind: "service", refId: "svc-1", name: "Plano Growth", price: 1 },
          ],
        },
      },
    });
    await invoice(tenantId, {
      clientId: client.id,
      amount: 500,
      proposalId: proposal.id,
    });

    const result = await report(tenantId);
    expect(result.rows[0].planKey).toBe("service:svc-1");
    expect(result.rows[0].planName).toBe("Plano Growth");
    expect(result.byPlan).toHaveLength(1);

    const filtered = await report(tenantId, { planKey: "service:outro" });
    expect(filtered.rows).toEqual([]);
  });

  it("sem vínculo histórico: 'Plano não identificado'", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);
    await invoice(tenantId, { clientId: client.id, amount: 500 });

    const result = await report(tenantId);
    expect(result.rows[0].planKey).toBe(PLAN_UNKNOWN_KEY);
    expect(result.rows[0].planName).toBe("Plano não identificado");
  });
});

describe("tenant e espaço", () => {
  it("fatura e custo de outro tenant ou espaço não entram; filtro de cliente alheio volta vazio", async () => {
    const tenantId = novoTenant();
    const outro = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await close(tenantId);
    await invoice(tenantId, { clientId: client.id, amount: 100 });

    const alheio = await plainClient(outro);
    await invoice(outro, { clientId: alheio.id, amount: 9999 });
    // Mesmo tenant, outro espaço, mesmo cliente.
    await invoice(tenantId, {
      clientId: client.id,
      amount: 8888,
      space: "solar",
    });

    const result = await report(tenantId);
    expect(result.rows).toHaveLength(1);
    expect(result.totals.revenueExpected).toBe(100);

    const spoofed = await report(tenantId, { clientId: alheio.id });
    expect(spoofed.rows).toEqual([]);
    expect(spoofed.totals.revenueExpected).toBe(0);

    const solar = await report(tenantId, {}, "solar");
    expect(solar.rows.map((r) => r.revenueExpected)).toEqual([8888]);
  });
});

describe("em andamento", () => {
  it("mês corrente: estimativa ao vivo, sem realizado", async () => {
    const tenantId = novoTenant();
    const addon = await aiAddon(tenantId);
    const { client } = await clienteBolten(tenantId, addon);
    await invoice(tenantId, {
      clientId: client.id,
      amount: 250,
      dueDate: new Date("2026-11-10T00:00:00Z"),
    });

    const result = await report(
      tenantId,
      {},
      SPACE,
      "2026-11",
      new Date("2026-11-15T12:00:00Z"),
    );
    expect(result.status).toBe("EM_ANDAMENTO");
    expect(result.rows[0].revenueExpected).toBe(250);
    expect(result.rows[0].marginRealized).toBeNull();
    expect(result.rows[0].boltenReal).toBeNull();
  });
});
