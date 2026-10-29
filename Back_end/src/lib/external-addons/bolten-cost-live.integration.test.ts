/**
 * Previsto ao vivo do custo Bolten contra Postgres real (PR 4D.1).
 *
 * O que só aparece com banco: o filtro por tenant/espaço, contrato assinado e
 * vivo, vínculo operacional, vigência (início/fim) e — principalmente — que a
 * leitura NÃO grava nada (nenhuma Invoice, nenhum entitlement alterado) e que o
 * guard do painel barra quem não é admin.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { PrecificaController } from "@backend/precifica/precifica.controller";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { nestAsJson } from "../../../../test/nest-as-response";
import { getBoltenCostForecast } from "./bolten-cost-live";

const precifica = new PrecificaController();
const GET = () => nestAsJson(() => precifica.custoPrevisto());

const TZ = "America/Sao_Paulo";
const NOW = new Date("2026-10-13T15:00:00.000Z");
const SPACE = "marketing";
const tenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  const where = { tenantId: { in: tenants } };
  await prisma.clientFeatureEntitlement.deleteMany({ where });
  await prisma.contract.deleteMany({ where });
  await prisma.clientIntegration.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.externalAddon.deleteMany({ where });
  tenants.length = 0;
  vi.mocked(requireTenantAdmin).mockReset();
});

function novoTenant(): string {
  const tenantId = `t-4d1-${randomUUID()}`;
  tenants.push(tenantId);
  return tenantId;
}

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

async function cliente(
  tenantId: string,
  opts: {
    space?: string;
    linked?: boolean;
    contractStatus?: "SIGNED" | "DRAFT";
  } = {},
) {
  const space = opts.space ?? SPACE;
  const client = await prisma.client.create({
    data: { tenantId, space, companyName: `Cliente ${randomUUID()}` },
  });
  if (opts.linked !== false) {
    await prisma.clientIntegration.create({
      data: {
        tenantId,
        space,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: `proj-${randomUUID()}`,
        status: "CONNECTED",
      },
    });
  }
  const contract = await prisma.contract.create({
    data: {
      tenantId,
      space,
      clientId: client.id,
      title: "Plano Pro",
      duration: "MONTHLY",
      startDate: new Date("2026-09-01T12:00:00Z"),
      endDate: new Date("2027-09-01T12:00:00Z"),
      content: "Contrato de teste",
      status: opts.contractStatus ?? "SIGNED",
    },
  });
  return { client, contract };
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
    active?: boolean;
    price?: number | null;
    sourceId?: string;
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
      sourceId: parts.sourceId ?? randomUUID(),
      contractId: parts.contract.id,
      quantity: parts.quantity ?? 1,
      active: parts.active ?? true,
      startedAt: parts.startedAt ?? new Date("2026-09-01T12:00:00Z"),
      endedAt: parts.endedAt ?? null,
      attributedMonthlyPrice: parts.price === undefined ? 100 : parts.price,
    },
  });
}

const scope = (tenantId: string) => ({ tenantId, space: SPACE });

describe("getBoltenCostForecast", () => {
  it("calcula custo e margem a partir dos entitlements reais", async () => {
    const tenantId = novoTenant();
    const crm = await addon(tenantId, "bolten.crm");
    const agent = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, {
      ...c,
      addon: crm,
      quantity: 3,
      price: 150,
    });
    // Duas origens da mesma ferramenta por projeto: conta uma vez.
    await entitlement(tenantId, { ...c, addon: agent, price: 100 });
    await entitlement(tenantId, { ...c, addon: agent, price: 50 });

    const report = await getBoltenCostForecast(scope(tenantId), NOW, TZ);

    expect(report.month).toMatchObject({
      competencia: "2026-10",
      daysInMonth: 31,
    });
    expect(report.clients).toHaveLength(1);
    const [row] = report.clients;
    expect(
      row.lines.map((l) => [l.featureKey, l.units, l.forecastCostBRL]),
    ).toEqual([
      ["bolten.ai_agent", 1, 60],
      ["bolten.crm", 3, 60],
    ]);
    expect(row).toMatchObject({
      boltenCostBRL: 120,
      revenueBRL: 300,
      marginBRL: 180,
      marginPercent: 60,
    });
    expect(report.contractTitlesByClient[c.client.id]).toEqual(["Plano Pro"]);
  });

  it("pró-rata com início e término dentro do mês", async () => {
    const tenantId = novoTenant();
    const agent = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, {
      ...c,
      addon: agent,
      startedAt: new Date("2026-10-11T15:00:00Z"),
      endedAt: new Date("2026-10-21T15:00:00Z"),
      active: false,
    });
    const [row] = (await getBoltenCostForecast(scope(tenantId), NOW, TZ))
      .clients;
    // 11..20 = 10 dias de 31.
    expect(row.lines[0]).toMatchObject({
      activeDays: 10,
      forecastCostBRL: 19.35,
    });
  });

  it("não inclui outro tenant nem outro espaço", async () => {
    const mine = novoTenant();
    const other = novoTenant();
    const myAddon = await addon(mine, "bolten.ai_agent");
    const otherAddon = await addon(other, "bolten.ai_agent");
    const otherSpaceAddon = await addon(mine, "bolten.crm", "agencia");

    const own = await cliente(mine);
    await entitlement(mine, { ...own, addon: myAddon });
    const foreign = await cliente(other);
    await entitlement(other, { ...foreign, addon: otherAddon });
    const foreignSpace = await cliente(mine, { space: "agencia" });
    await entitlement(mine, {
      ...foreignSpace,
      addon: otherSpaceAddon,
      space: "agencia",
    });

    const report = await getBoltenCostForecast(scope(mine), NOW, TZ);
    expect(report.clients.map((c) => c.clientId)).toEqual([own.client.id]);
    expect(report.totals.boltenCostBRL).toBe(60);
  });

  it("ignora contrato não assinado e cliente sem vínculo Bolten", async () => {
    const tenantId = novoTenant();
    const agent = await addon(tenantId, "bolten.ai_agent");
    const draft = await cliente(tenantId, { contractStatus: "DRAFT" });
    await entitlement(tenantId, { ...draft, addon: agent });
    const unlinked = await cliente(tenantId, { linked: false });
    await entitlement(tenantId, { ...unlinked, addon: agent });

    const report = await getBoltenCostForecast(scope(tenantId), NOW, TZ);
    expect(report.clients).toEqual([]);
    expect(report.totals.boltenCostBRL).toBe(0);
  });

  it("receita não apurada não vira zero: custo entra, margem não", async () => {
    const tenantId = novoTenant();
    const agent = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    await entitlement(tenantId, { ...c, addon: agent, price: null });

    const report = await getBoltenCostForecast(scope(tenantId), NOW, TZ);
    expect(report.clients[0]).toMatchObject({
      boltenCostBRL: 60,
      revenueBRL: null,
      marginBRL: null,
    });
    expect(report.totals.clientsWithoutRevenue).toBe(1);
  });

  it("é somente leitura: nenhuma Invoice (PAYABLE) nasce e o entitlement não muda", async () => {
    const tenantId = novoTenant();
    const agent = await addon(tenantId, "bolten.ai_agent");
    const c = await cliente(tenantId);
    const created = await entitlement(tenantId, { ...c, addon: agent });

    await getBoltenCostForecast(scope(tenantId), NOW, TZ);

    expect(await prisma.invoice.count({ where: { tenantId } })).toBe(0);
    const after = await prisma.clientFeatureEntitlement.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(after.updatedAt.getTime()).toBe(created.updatedAt.getTime());
  });
});

describe("GET /api/painel/precifica/external-addons/custo-previsto", () => {
  it("barra quem não é admin do tenant (403)", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(new ForbiddenError());
    const response = await GET();
    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty("forecast");
  });

  it("admin recebe só o tenant dele", async () => {
    const mine = novoTenant();
    const other = novoTenant();
    const myAddon = await addon(mine, "bolten.ai_agent");
    const otherAddon = await addon(other, "bolten.ai_agent");
    const own = await cliente(mine);
    await entitlement(mine, { ...own, addon: myAddon });
    const foreign = await cliente(other);
    await entitlement(other, { ...foreign, addon: otherAddon });
    vi.mocked(requireTenantAdmin).mockResolvedValue({
      tenantId: mine,
    } as Awaited<ReturnType<typeof requireTenantAdmin>>);

    const response = await GET();
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(
      json.forecast.clients.map((c: { clientId: string }) => c.clientId),
    ).toEqual([own.client.id]);
  });
});
