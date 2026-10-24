/**
 * Apuração mensal e conciliação do custo Bolten (PR 4D.2) contra o Postgres
 * de teste. Cada teste usa um tenant ISOLADO (`t-4d2-…`), então nada se mistura
 * com os dados reais do banco de teste. Nenhuma chamada à Bolten; relógio e
 * fuso injetados.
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
  ConflictError,
  NotFoundError,
  BadRequestError,
} from "@backend/lib/api-errors";
import { getRealizedProfit } from "@backend/lib/financeiro/stats";
import {
  softDeleteInvoice,
  updateInvoice,
} from "@backend/lib/financeiro/repository";
import {
  closeBoltenCompetence,
  getCompetenceReport,
  reconcileBoltenCompetence,
} from "./bolten-cost-accrual-repository";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TZ = "America/Sao_Paulo";
const SPACE = "marketing";
const COMPETENCE = "2026-10";
const NOW = new Date("2026-11-01T12:00:00Z");
const tenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  const where = { tenantId: { in: tenants } };
  await prisma.boltenProjectAction.deleteMany({ where });
  await prisma.clientIntegrationLinkEvent.deleteMany({ where });
  await prisma.externalAddonCostAccrual.deleteMany({ where });
  await prisma.commercialFlowEvent.deleteMany({ where });
  await prisma.clientFeatureEntitlement.deleteMany({ where });
  await prisma.contract.deleteMany({ where });
  await prisma.clientIntegration.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.tool.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.externalAddon.deleteMany({ where });
  tenants.length = 0;
});

function novoTenant(): string {
  const tenantId = `t-4d2-${randomUUID()}`;
  tenants.push(tenantId);
  return tenantId;
}

const scopeOf = (tenantId: string, space = SPACE) => ({ tenantId, space });

async function addon(
  tenantId: string,
  featureKey: "bolten.crm" | "bolten.ai_agent",
  space = SPACE,
) {
  const crm = featureKey === "bolten.crm";
  return prisma.externalAddon.create({
    data: {
      tenantId,
      space,
      internalName: featureKey,
      commercialName: crm ? "CRM (por usuário)" : "Agente de IA",
      slug: `${featureKey.replace(".", "-")}-${randomUUID()}`,
      provider: "BOLTEN",
      featureKey,
      active: false,
      costAmount: crm ? 20 : 60,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: crm ? "PER_UNIT_MONTHLY" : "PER_CLIENT_MONTHLY",
      targetMarginPercent: 30,
      suggestedPrice: 100,
    },
  });
}

async function cliente(tenantId: string, space = SPACE) {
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
  // O vínculo já existia antes da competência.
  await prisma.clientIntegration.update({
    where: { id: integration.id },
    data: { createdAt: new Date("2026-08-01T12:00:00Z") },
  });
  const contract = await prisma.contract.create({
    data: {
      tenantId,
      space,
      clientId: client.id,
      title: "Plano Pro",
      duration: "MONTHLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2027-08-01T12:00:00Z"),
      content: "Contrato de teste",
      status: "SIGNED",
    },
  });
  return { client, contract, integration };
}

async function entitlement(
  tenantId: string,
  parts: {
    client: { id: string };
    contract: { id: string };
    addon: { id: string; featureKey: string };
    space?: string;
    quantity?: number;
    startedAt?: Date;
    endedAt?: Date | null;
  },
) {
  return prisma.clientFeatureEntitlement.create({
    data: {
      tenantId,
      space: parts.space ?? SPACE,
      clientId: parts.client.id,
      externalAddonId: parts.addon.id,
      featureKey: parts.addon.featureKey,
      sourceType: "SERVICE",
      sourceId: randomUUID(),
      contractId: parts.contract.id,
      quantity: parts.quantity ?? 1,
      active: true,
      startedAt: parts.startedAt ?? new Date("2026-08-01T12:00:00Z"),
      endedAt: parts.endedAt ?? null,
      attributedMonthlyPrice: 100,
    },
  });
}

let sequence = 0;
async function appliedAction(
  tenantId: string,
  c: {
    client: { id: string };
    integration: { id: string; externalId: string | null };
  },
  action: "DEACTIVATE_PROJECT" | "REACTIVATE_PROJECT",
  appliedAt: Date,
  // Por padrão a ação é do projeto vinculado ao cliente (como no 4B).
  externalProjectId: string = c.integration.externalId ?? "proj-x",
  space = SPACE,
) {
  sequence += 1;
  return prisma.boltenProjectAction.create({
    data: {
      tenantId,
      space,
      clientId: c.client.id,
      dealId: `deal-${randomUUID()}`,
      integrationId: c.integration.id,
      externalProjectId,
      action,
      status: "APPLIED",
      sequence,
      requestedAt: appliedAt,
      reason: action === "DEACTIVATE_PROJECT" ? "SUSPENDED" : "ACTIVE",
      dedupKey: `${c.client.id}:${sequence}:${randomUUID()}`,
      appliedAt,
      confirmedAt: appliedAt,
    },
  });
}

const close = (tenantId: string, competence = COMPETENCE, space = SPACE) =>
  closeBoltenCompetence(scopeOf(tenantId, space), competence, {
    now: NOW,
    timeZone: TZ,
  });

const accruals = (tenantId: string, competence = COMPETENCE) =>
  prisma.externalAddonCostAccrual.findMany({
    where: { tenantId, competence },
    orderBy: [{ clientId: "asc" }, { externalAddonId: "asc" }],
  });

/** Só o que o fechamento congela — para provar que nada disso muda. */
const forecastFields = async (tenantId: string, competence = COMPETENCE) =>
  (await accruals(tenantId, competence)).map((row) => ({
    clientId: row.clientId,
    externalAddonId: row.externalAddonId,
    featureKey: row.featureKey,
    billingMode: row.billingMode,
    unitDays: Number(row.unitDays),
    activeDays: row.activeDays,
    offDays: row.offDays,
    daysInMonth: row.daysInMonth,
    unitCostSnapshot: Number(row.unitCostSnapshot),
    forecastAmount: Number(row.forecastAmount),
    lockedAt: row.lockedAt,
  }));

const payables = (tenantId: string) =>
  prisma.invoice.findMany({ where: { tenantId, type: "PAYABLE" } });

const tools = (tenantId: string) =>
  prisma.tool.findMany({ where: { tenantId } });

async function payRealBill(tenantId: string, amount: number) {
  const [invoice] = await payables(tenantId);
  await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      amount,
      paidAmount: amount,
      status: "PAID",
      paidAt: new Date("2026-11-12T15:00:00Z"),
    },
  });
  return invoice.id;
}

describe("fechamento", () => {
  it("grava as linhas com o custo unitário congelado e uma conta a pagar provisória", async () => {
    const tenantId = novoTenant();
    const crm = await addon(tenantId, "bolten.crm");
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: crm, quantity: 3 });
    // Combo + avulso da mesma ferramenta por projeto: conta uma vez.
    await entitlement(tenantId, { ...c, addon: ai });
    await entitlement(tenantId, { ...c, addon: ai });

    const result = await close(tenantId);

    expect(result).toMatchObject({
      competence: COMPETENCE,
      status: "FECHADO",
      skipped: false,
      lines: 2,
      forecastTotalBRL: 120,
    });
    const rows = await accruals(tenantId);
    expect(
      rows.map((r) => [
        r.featureKey,
        Number(r.unitCostSnapshot),
        Number(r.unitDays),
        Number(r.forecastAmount),
        r.lockedAt !== null,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["bolten.crm", 20, 93, 60, true],
        ["bolten.ai_agent", 60, 31, 60, true],
      ]),
    );

    const [bill] = await payables(tenantId);
    expect(await payables(tenantId)).toHaveLength(1);
    expect(bill).toMatchObject({
      status: "PENDING",
      recurring: false,
      recurringGroupId: null,
      clientId: null,
      category: "Repasse Bolten",
    });
    expect(Number(bill.amount)).toBe(120);
    expect(bill.dueDate.toISOString().slice(0, 10)).toBe("2026-11-10");
    // Cada linha aponta para a MESMA conta.
    expect(new Set(rows.map((r) => r.realPayableInvoiceId))).toEqual(
      new Set([bill.id]),
    );
    // A ferramenta Repasse nasce inativa (não gera série recorrente).
    const [tool] = await tools(tenantId);
    expect(tool).toMatchObject({ name: "Repasse Bolten", active: false });
    expect(bill.toolId).toBe(tool.id);
  });

  it("não considera o projeto desligado: DEACTIVATE/REACTIVATE confirmados viram dias OFF", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await appliedAction(
      tenantId,
      c,
      "DEACTIVATE_PROJECT",
      new Date("2026-10-10T15:00:00Z"),
    );
    await appliedAction(
      tenantId,
      c,
      "REACTIVATE_PROJECT",
      new Date("2026-10-20T15:00:00Z"),
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ activeDays: 21, offDays: 10 });
    expect(Number(row.forecastAmount)).toBe(40.65);
  });

  it("ações de outro projeto/cliente não afetam o cliente", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const a = await cliente(tenantId);
    const b = await cliente(tenantId);
    await entitlement(tenantId, { ...a, addon: ai });
    await appliedAction(
      tenantId,
      b,
      "DEACTIVATE_PROJECT",
      new Date("2026-10-01T15:00:00Z"),
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ clientId: a.client.id, offDays: 0 });
  });

  it("fechar duas vezes não duplica linhas, conta nem ferramenta", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });

    await close(tenantId);
    await close(tenantId);

    expect(await accruals(tenantId)).toHaveLength(1);
    expect(await payables(tenantId)).toHaveLength(1);
    expect(await tools(tenantId)).toHaveLength(1);
  });

  it("fechamento paralelo: uma conta e uma ferramenta", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });

    await Promise.all([close(tenantId), close(tenantId)]);

    expect(await accruals(tenantId)).toHaveLength(1);
    expect(await payables(tenantId)).toHaveLength(1);
    expect(await tools(tenantId)).toHaveLength(1);
  });

  it("reaproveita a ferramenta 'Repasse Bolten' que já existe (a mais antiga)", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    const first = await prisma.tool.create({
      data: {
        tenantId,
        space: SPACE,
        name: "repasse bolten",
        cost: 0,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    });
    await prisma.tool.create({
      data: { tenantId, space: SPACE, name: "Repasse Bolten", cost: 0 },
    });

    await close(tenantId);

    expect(await tools(tenantId)).toHaveLength(2);
    const [bill] = await payables(tenantId);
    expect(bill.toolId).toBe(first.id);
  });

  it("conta cancelada é refeita; viva é reaproveitada (nunca duas vivas)", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await close(tenantId);
    const [first] = await payables(tenantId);

    await close(tenantId);
    expect(await payables(tenantId)).toHaveLength(1);

    await prisma.invoice.update({
      where: { id: first.id },
      data: { status: "CANCELLED" },
    });
    await close(tenantId);
    const all = await payables(tenantId);
    expect(all).toHaveLength(2);
    expect(all.filter((i) => i.status !== "CANCELLED")).toHaveLength(1);
  });

  it("outro tenant e outro espaço ficam de fora", async () => {
    const tenantId = novoTenant();
    const other = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    const otherAi = await addon(other, "bolten.ai_agent");
    const o = await cliente(other);
    await entitlement(other, { ...o, addon: otherAi });

    await close(tenantId);

    expect(await accruals(tenantId)).toHaveLength(1);
    expect(await accruals(other)).toHaveLength(0);
    const otherSpace = await close(tenantId, COMPETENCE, "solar");
    expect(otherSpace.lines).toBe(0);
  });

  it("sem previsto (tudo desligado): linhas com custo zero e nenhuma conta", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await appliedAction(
      tenantId,
      c,
      "DEACTIVATE_PROJECT",
      new Date("2026-09-20T15:00:00Z"),
    );

    const result = await close(tenantId);

    expect(result).toMatchObject({ lines: 1, forecastTotalBRL: 0 });
    expect(await payables(tenantId)).toHaveLength(0);
    await expect(
      reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, { now: NOW }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("conciliação", () => {
  async function twoClients(tenantId: string) {
    const ai = await addon(tenantId, "bolten.ai_agent");
    const crm = await addon(tenantId, "bolten.crm");
    const a = await cliente(tenantId);
    const b = await cliente(tenantId);
    await entitlement(tenantId, { ...a, addon: ai });
    await entitlement(tenantId, { ...b, addon: crm, quantity: 2 });
    return { a, b };
  }

  it("exige a conta paga; depois rateia o real exatamente e trava a competência", async () => {
    const tenantId = novoTenant();
    await twoClients(tenantId);
    await close(tenantId);

    await expect(
      reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, { now: NOW }),
    ).rejects.toBeInstanceOf(ConflictError);

    // A Bolten cobrou R$ 133,33 (previsto: 60 + 40 = 100).
    const invoiceId = await payRealBill(tenantId, 133.33);
    const result = await reconcileBoltenCompetence(
      scopeOf(tenantId),
      COMPETENCE,
      { now: NOW },
    );

    expect(result).toMatchObject({
      alreadyReconciled: false,
      realTotalBRL: 133.33,
      forecastTotalBRL: 100,
      payableInvoiceId: invoiceId,
    });
    const rows = await accruals(tenantId);
    const real = rows.map((r) => Math.round(Number(r.realAmount) * 100));
    expect(real.reduce((a, b) => a + b, 0)).toBe(13333);
    // Proporção 60:40 → 80,00 e 53,33 (sobra de centavo determinística).
    expect(real.sort((x, y) => y - x)).toEqual([8000, 5333]);
    expect(rows.every((r) => r.lockedAt !== null)).toBe(true);
    expect(rows.every((r) => r.realPayableInvoiceId === invoiceId)).toBe(true);
  });

  it("rateio com centavos: três linhas iguais somam exatamente o real", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    for (let i = 0; i < 3; i += 1) {
      const c = await cliente(tenantId);
      await entitlement(tenantId, { ...c, addon: ai });
    }
    await close(tenantId);
    await payRealBill(tenantId, 100);

    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });

    const cents = (await accruals(tenantId)).map((r) =>
      Math.round(Number(r.realAmount) * 100),
    );
    expect(cents.sort()).toEqual([3333, 3333, 3334]);
  });

  it("conciliar duas vezes é idempotente; competência travada não é refeita", async () => {
    const tenantId = novoTenant();
    const { a } = await twoClients(tenantId);
    await close(tenantId);
    await payRealBill(tenantId, 100);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });
    const before = await accruals(tenantId);

    const again = await reconcileBoltenCompetence(
      scopeOf(tenantId),
      COMPETENCE,
      { now: NOW },
    );
    expect(again.alreadyReconciled).toBe(true);

    // O passado não muda: custo do add-on, vigência e novo entitlement depois.
    await prisma.externalAddon.updateMany({
      where: { tenantId, featureKey: "bolten.ai_agent" },
      data: { costAmount: 999 },
    });
    await prisma.clientFeatureEntitlement.updateMany({
      where: { tenantId, clientId: a.client.id },
      data: { endedAt: new Date("2026-10-02T12:00:00Z") },
    });
    const refreshed = await close(tenantId);
    expect(refreshed).toMatchObject({ status: "CONCILIADO", skipped: true });
    expect(await accruals(tenantId)).toEqual(before);
  });

  it("competência FECHADA não é recalculada: custo do add-on muda, fecha de novo, nada muda", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await close(tenantId);
    const before = await forecastFields(tenantId);
    expect(before[0]).toMatchObject({
      unitCostSnapshot: 60,
      forecastAmount: 60,
    });

    await prisma.externalAddon.update({
      where: { id: ai.id },
      data: { costAmount: 70 },
    });
    const again = await close(tenantId);

    expect(again).toMatchObject({ status: "FECHADO", skipped: true });
    expect(await forecastFields(tenantId)).toEqual(before);
  });

  it("competência FECHADA não muda com entitlement retroativo", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const crm = await addon(tenantId, "bolten.crm");
    const c = await cliente(tenantId);
    const ent = await entitlement(tenantId, { ...c, addon: ai });
    await entitlement(tenantId, { ...c, addon: crm, quantity: 2 });
    await close(tenantId);
    const before = await forecastFields(tenantId);

    // Alteração retroativa: encerra a vigência no começo do mês, muda a
    // quantidade do CRM e cria uma origem nova.
    await prisma.clientFeatureEntitlement.update({
      where: { id: ent.id },
      data: { endedAt: new Date("2026-10-02T12:00:00Z") },
    });
    await prisma.clientFeatureEntitlement.updateMany({
      where: { tenantId, externalAddonId: crm.id },
      data: { quantity: 9 },
    });
    await entitlement(tenantId, { ...c, addon: crm, quantity: 4 });
    await close(tenantId);

    expect(await forecastFields(tenantId)).toEqual(before);
    const report = await getCompetenceReport(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
      timeZone: TZ,
    });
    expect(report.status).toBe("FECHADO");
    expect(report.summary.forecastBRL).toBe(100);
  });

  it("conciliar só acrescenta o realizado: o previsto fica bit a bit igual", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const crm = await addon(tenantId, "bolten.crm");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await entitlement(tenantId, { ...c, addon: crm, quantity: 2 });
    await close(tenantId);
    const before = await forecastFields(tenantId);
    expect(before.every((row) => row.lockedAt !== null)).toBe(true);
    const lockedAtBefore = before.map((row) => row.lockedAt?.toISOString());

    await payRealBill(tenantId, 123.45);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });

    expect(await forecastFields(tenantId)).toEqual(before);
    const after = await accruals(tenantId);
    // lockedAt é do FECHAMENTO: a conciliação não o reescreve.
    expect(after.map((row) => row.lockedAt?.toISOString())).toEqual(
      lockedAtBefore,
    );
    expect(after.every((row) => row.reconciledAt !== null)).toBe(true);
    expect(after.every((row) => row.realAmount !== null)).toBe(true);
  });

  it("não fecha o mês corrente (em andamento) nem competência no futuro", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });

    await expect(close(tenantId, "2026-11")).rejects.toBeInstanceOf(
      BadRequestError,
    );
    await expect(close(tenantId, "2027-01")).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(await accruals(tenantId)).toHaveLength(0);
  });

  it("não conciliar competência sem fechamento", async () => {
    const tenantId = novoTenant();
    await expect(
      reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("competência de outro tenant/espaço não é conciliável", async () => {
    const tenantId = novoTenant();
    await twoClients(tenantId);
    await close(tenantId);
    await payRealBill(tenantId, 100);

    await expect(
      reconcileBoltenCompetence(scopeOf("outro-tenant-4d2"), COMPETENCE, {
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      reconcileBoltenCompetence(scopeOf(tenantId, "solar"), COMPETENCE, {
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      reconcileBoltenCompetence(scopeOf(tenantId), "2026-9", { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("lucro e contabilidade", () => {
  it("accrual não é despesa: o lucro só desconta a conta PAGA, uma única vez", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    // Receita paga em novembro (a conta Bolten vence em 10/11).
    await prisma.invoice.create({
      data: {
        tenantId,
        space: SPACE,
        type: "RECEIVABLE",
        description: "Receita",
        amount: 1000,
        dueDate: new Date("2026-11-15T00:00:00Z"),
        status: "PAID",
        paidAt: new Date("2026-11-15T15:00:00Z"),
      },
    });
    const profit = () =>
      getRealizedProfit({ space: SPACE, month: 11, year: 2026, tenantId });

    await close(tenantId);
    // Fechado + conta PENDING com o previsto: nada é despesa realizada.
    expect(await profit()).toBe(1000);

    await payRealBill(tenantId, 130);
    expect(await profit()).toBe(870);

    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });
    await close(tenantId);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });
    // Conciliar/fechar de novo nunca desconta duas vezes.
    expect(await profit()).toBe(870);
    expect(await payables(tenantId)).toHaveLength(1);
  });

  it("conta conciliada não é editada (valor/vencimento) nem excluída; anotação pode", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await close(tenantId);
    const invoiceId = await payRealBill(tenantId, 90);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });
    const finance = { tenantId, canSeeSensitive: true } as Parameters<
      typeof updateInvoice
    >[2];

    await expect(
      updateInvoice(invoiceId, { amount: 500 }, finance),
    ).rejects.toThrow(/conciliada/);
    await expect(
      updateInvoice(invoiceId, { dueDate: "2026-12-01" }, finance),
    ).rejects.toThrow(/conciliada/);
    await expect(softDeleteInvoice(invoiceId, finance)).rejects.toThrow(
      /conciliada/,
    );
    await expect(
      updateInvoice(invoiceId, { notes: "NF 123" }, finance),
    ).resolves.toBeTruthy();
  });
});

describe("relatório", () => {
  it("em andamento → fechado → conciliado, com real null antes de conciliar", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    const report = (competence: string | null = COMPETENCE) =>
      getCompetenceReport(scopeOf(tenantId), competence, {
        now: NOW,
        timeZone: TZ,
      });

    const live = await report();
    expect(live.status).toBe("EM_ANDAMENTO");
    expect(live.canClose).toBe(true);
    expect(live.summary).toMatchObject({ forecastBRL: 60, realBRL: null });
    expect(live.payable).toBeNull();
    // Em andamento não grava nada.
    expect(await accruals(tenantId)).toHaveLength(0);
    expect(await payables(tenantId)).toHaveLength(0);

    await close(tenantId);
    const closed = await report();
    expect(closed.status).toBe("FECHADO");
    expect(closed.canClose).toBe(false);
    expect(closed.summary.realBRL).toBeNull();
    expect(closed.summary.differenceBRL).toBeNull();
    expect(closed.canReconcile).toBe(false);
    expect(closed.payable).toMatchObject({ status: "PENDING", amount: 60 });
    expect(closed.availableCompetences[0]).toBe("2026-11");
    expect(closed.availableCompetences).toContain(COMPETENCE);

    await payRealBill(tenantId, 66);
    expect((await report()).canReconcile).toBe(true);
    await reconcileBoltenCompetence(scopeOf(tenantId), COMPETENCE, {
      now: NOW,
    });
    const done = await report();
    expect(done.status).toBe("CONCILIADO");
    expect(done.summary).toEqual({
      forecastBRL: 60,
      realBRL: 66,
      differenceBRL: 6,
      differencePercent: 10,
    });
    expect(done.lines[0]).toMatchObject({ forecastAmount: 60, realAmount: 66 });
  });

  it("competência no futuro é recusada", async () => {
    const tenantId = novoTenant();
    await expect(
      getCompetenceReport(scopeOf(tenantId), "2027-05", {
        now: NOW,
        timeZone: TZ,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("histórico de vínculo Bolten", () => {
  const linkEvent = (
    tenantId: string,
    clientId: string,
    kind: "LINKED" | "UNLINKED",
    externalId: string,
    at: string,
    space = SPACE,
  ) =>
    prisma.clientIntegrationLinkEvent.create({
      data: {
        tenantId,
        space,
        clientId,
        platform: "BOLTEN",
        kind,
        externalId,
        occurredAt: new Date(at),
      },
    });

  it("vincula dia 1, desvincula dia 10, revincula dia 20: dias 10..19 NÃO contam", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await linkEvent(
      tenantId,
      c.client.id,
      "LINKED",
      "p1",
      "2026-10-01T12:00:00Z",
    );
    await linkEvent(
      tenantId,
      c.client.id,
      "UNLINKED",
      "p1",
      "2026-10-10T12:00:00Z",
    );
    await linkEvent(
      tenantId,
      c.client.id,
      "LINKED",
      "p1",
      "2026-10-20T12:00:00Z",
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ activeDays: 21, offDays: 0 });
    expect(Number(row.forecastAmount)).toBe(40.65);
    // Tudo sustentado por evento registrado.
    expect(row.linkEstimated).toBe(false);
  });

  it("troca de projeto: o OFF do projeto antigo não desliga o novo", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await linkEvent(
      tenantId,
      c.client.id,
      "LINKED",
      "proj-A",
      "2026-09-01T12:00:00Z",
    );
    await linkEvent(
      tenantId,
      c.client.id,
      "UNLINKED",
      "proj-A",
      "2026-10-10T12:00:00Z",
    );
    await linkEvent(
      tenantId,
      c.client.id,
      "LINKED",
      "proj-B",
      "2026-10-10T12:00:00Z",
    );
    await appliedAction(
      tenantId,
      c,
      "DEACTIVATE_PROJECT",
      new Date("2026-10-05T15:00:00Z"),
      "proj-A",
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    // A: dias 1..4 ativos e 5..9 OFF; B: 10..31 ativo (22 dias).
    expect(row).toMatchObject({ activeDays: 26, offDays: 5 });
  });

  it("sem histórico: usa a linha de ClientIntegration e marca como ESTIMADO", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ activeDays: 31, linkEstimated: true });
  });

  it("desvínculo registrado depois do histórico: o antes é estimado, o depois é fato", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    // O cliente já estava vinculado antes do histórico (linha de agosto) e
    // foi desvinculado no dia 11 — só esse evento existe.
    await linkEvent(
      tenantId,
      c.client.id,
      "UNLINKED",
      "p1",
      "2026-10-11T12:00:00Z",
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ activeDays: 10, linkEstimated: true });
  });

  it("evento de outro tenant ou espaço não entra", async () => {
    const tenantId = novoTenant();
    const ai = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: ai });
    await linkEvent(
      tenantId,
      c.client.id,
      "LINKED",
      "p1",
      "2026-09-01T12:00:00Z",
    );
    // Mesmo clientId, outro espaço e outro tenant: desvínculos que não valem.
    await linkEvent(
      tenantId,
      c.client.id,
      "UNLINKED",
      "p1",
      "2026-10-05T12:00:00Z",
      "solar",
    );
    const other = novoTenant();
    await linkEvent(
      other,
      c.client.id,
      "UNLINKED",
      "p1",
      "2026-10-05T12:00:00Z",
    );

    await close(tenantId);

    const [row] = await accruals(tenantId);
    expect(row).toMatchObject({ activeDays: 31, linkEstimated: false });
  });
});
