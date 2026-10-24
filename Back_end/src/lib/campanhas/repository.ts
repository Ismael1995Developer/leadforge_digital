/**
 * Repositório do módulo de Gestão de Tráfego / Campanhas — PostgreSQL (Prisma).
 * Escopado pelo espaço ativo. Campanhas e orçamento por cliente + mês/ano;
 * diário de métricas por campanha (uma linha por dia).
 */

import { prisma } from "@backend/lib/prisma";
import type {
  AdCampaign,
  AdDailyEntry,
  AdBudget,
  AdGoals,
  Prisma,
} from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  daysInMonth,
  audienceGroupLabel,
  AD_PLATFORM_LABELS,
  type AdPlatform,
} from "./constants";
import { ZERO_METRICS, sumMetrics, computeKpis, rateKpis } from "./kpis";
import type {
  AdBudgetDTO,
  AdBreakdownRow,
  AdCampaignDTO,
  AdCampaignFilters,
  AdDailyEntryDTO,
  AdDashboardDTO,
  AdDayPoint,
  AdDiarioDTO,
  AdGoalsDTO,
  AdMetrics,
  AdPlatformSummary,
  AdResumoDTO,
} from "./types";
import type {
  CampaignCreateInput,
  CampaignUpdateInput,
  BudgetInput,
  DailyEntryInput,
  GoalsInput,
} from "./validation";

const TENANT_ID = "leadforge";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function dateStr(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Date (UTC meia-noite) a partir de "yyyy-mm-dd". */
function toUtcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.AdCampaignInclude;

type CampaignWithClient = AdCampaign & {
  client?: { companyName: string } | null;
};

function entryMetrics(e: AdDailyEntry): AdMetrics {
  return {
    spend: dec(e.spend),
    impressions: e.impressions,
    clicks: e.clicks,
    visits: e.visits,
    carts: e.carts,
    conversions: e.conversions,
    conversionValue: dec(e.conversionValue),
    costOfSales: dec(e.costOfSales),
  };
}

export function toEntryDTO(e: AdDailyEntry): AdDailyEntryDTO {
  const iso = e.date.toISOString().slice(0, 10);
  return {
    id: e.id,
    campaignId: e.campaignId,
    date: iso,
    day: Number(iso.slice(8, 10)),
    ...entryMetrics(e),
  };
}

function toCampaignDTO(c: CampaignWithClient): AdCampaignDTO {
  return {
    id: c.id,
    clientId: c.clientId,
    clientName: c.client?.companyName ?? null,
    platform: c.platform as AdPlatform,
    name: c.name,
    campaignType: c.campaignType,
    objective: c.objective,
    funnelStage: c.funnelStage,
    audienceGroup: c.audienceGroup,
    kpiPrincipal: c.kpiPrincipal,
    dailyBudget: c.dailyBudget == null ? null : Number(c.dailyBudget),
    periodYear: c.periodYear,
    periodMonth: c.periodMonth,
    startDate: c.startDate ? c.startDate.toISOString() : null,
    endDate: c.endDate ? c.endDate.toISOString() : null,
    active: c.active,
    notes: c.notes,
    position: c.position,
    lifecycle: c.lifecycle,
    externalId: c.externalId,
    approvedAt: c.approvedAt ? c.approvedAt.toISOString() : null,
    lifecycleError: c.lifecycleError,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

function budgetUsed(spend: number, dailyBudget: number | null, days: number) {
  const planned = (dailyBudget ?? 0) * days;
  return planned > 0 ? (spend / planned) * 100 : null;
}

function toBudgetDTO(
  b: AdBudget | null,
  clientId: string,
  year: number,
  month: number,
): AdBudgetDTO {
  return {
    id: b?.id ?? null,
    clientId,
    periodYear: year,
    periodMonth: month,
    totalBudget: dec(b?.totalBudget ?? null),
    facebookBudget: dec(b?.facebookBudget ?? null),
    googleBudget: dec(b?.googleBudget ?? null),
    notes: b?.notes ?? null,
  };
}

// ---------------------------------------------------------------------------
// Campanhas
// ---------------------------------------------------------------------------

/** Campanhas do cliente no mês (com totais e KPIs do diário). */
export async function listCampaigns(
  filters: AdCampaignFilters,
): Promise<AdCampaignDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.AdCampaignWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    clientId: filters.clientId,
    periodYear: filters.periodYear,
    periodMonth: filters.periodMonth,
  };
  if (filters.platform) where.platform = filters.platform;

  const rows = await prisma.adCampaign.findMany({
    where,
    orderBy: [{ platform: "asc" }, { position: "asc" }, { createdAt: "asc" }],
    include: { ...includeClient, entries: true },
  });

  const days = daysInMonth(filters.periodYear, filters.periodMonth);
  return rows.map((c) => {
    const totals = sumMetrics(c.entries.map(entryMetrics));
    return {
      ...toCampaignDTO(c),
      totals,
      kpis: computeKpis(totals),
      budgetUsedPct: budgetUsed(
        totals.spend,
        c.dailyBudget == null ? null : Number(c.dailyBudget),
        days,
      ),
    };
  });
}

export async function getCampaign(id: string): Promise<AdCampaignDTO | null> {
  const space = await getActiveSpaceId();
  const c = await prisma.adCampaign.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return c ? toCampaignDTO(c) : null;
}

function toPrismaData(input: CampaignCreateInput | CampaignUpdateInput) {
  const { startDate, endDate, ...rest } = input;
  return {
    ...rest,
    ...(startDate !== undefined
      ? { startDate: startDate ? toUtcDate(startDate) : null }
      : {}),
    ...(endDate !== undefined
      ? { endDate: endDate ? toUtcDate(endDate) : null }
      : {}),
  };
}

export async function createCampaign(
  input: CampaignCreateInput,
  userId?: string,
): Promise<AdCampaignDTO> {
  const space = await getActiveSpaceId();
  const count = await prisma.adCampaign.count({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId: input.clientId,
      periodYear: input.periodYear,
      periodMonth: input.periodMonth,
      platform: input.platform,
      deletedAt: null,
    },
  });

  const c = await prisma.adCampaign.create({
    data: {
      ...(toPrismaData(input) as Prisma.AdCampaignUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      position: count,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toCampaignDTO(c);
}

export async function updateCampaign(
  id: string,
  input: CampaignUpdateInput,
): Promise<AdCampaignDTO> {
  const existing = await getCampaign(id);
  if (!existing) throw new NotFoundError("Campanha não encontrada");

  const c = await prisma.adCampaign.update({
    where: { id },
    data: toPrismaData(input) as Prisma.AdCampaignUncheckedUpdateInput,
    include: includeClient,
  });
  return toCampaignDTO(c);
}

export async function softDeleteCampaign(id: string): Promise<void> {
  const existing = await getCampaign(id);
  if (!existing) throw new NotFoundError("Campanha não encontrada");
  await prisma.adCampaign.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ---------------------------------------------------------------------------
// Diário (grade do mês por campanha)
// ---------------------------------------------------------------------------

/** Grade do diário: dias 1..N do mês da campanha, zero-preenchidos. */
export async function getDiario(campaignId: string): Promise<AdDiarioDTO> {
  const space = await getActiveSpaceId();
  const campaign = await prisma.adCampaign.findFirst({
    where: { id: campaignId, tenantId: TENANT_ID, space, deletedAt: null },
    include: { ...includeClient, entries: { orderBy: { date: "asc" } } },
  });
  if (!campaign) throw new NotFoundError("Campanha não encontrada");

  const byDate = new Map(
    campaign.entries.map((e) => [e.date.toISOString().slice(0, 10), e]),
  );

  const n = daysInMonth(campaign.periodYear, campaign.periodMonth);
  const days: AdDailyEntryDTO[] = [];
  for (let d = 1; d <= n; d++) {
    const iso = dateStr(campaign.periodYear, campaign.periodMonth, d);
    const found = byDate.get(iso);
    if (found) {
      days.push(toEntryDTO(found));
    } else {
      days.push({
        id: "",
        campaignId,
        date: iso,
        day: d,
        ...ZERO_METRICS,
      });
    }
  }

  const totals = sumMetrics(campaign.entries.map(entryMetrics));
  return {
    campaign: toCampaignDTO(campaign),
    days,
    totals,
    kpis: computeKpis(totals),
  };
}

function isZero(e: DailyEntryInput): boolean {
  return (
    e.spend === 0 &&
    e.impressions === 0 &&
    e.clicks === 0 &&
    e.visits === 0 &&
    e.carts === 0 &&
    e.conversions === 0 &&
    e.conversionValue === 0 &&
    e.costOfSales === 0
  );
}

/** Salva (upsert) a grade do diário; dias zerados são removidos. */
export async function upsertDailyEntries(
  campaignId: string,
  entries: DailyEntryInput[],
): Promise<AdDiarioDTO> {
  const space = await getActiveSpaceId();
  const exists = await prisma.adCampaign.findFirst({
    where: { id: campaignId, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!exists) throw new NotFoundError("Campanha não encontrada");

  const ops = entries.map((e) => {
    const date = toUtcDate(e.date);
    if (isZero(e)) {
      return prisma.adDailyEntry.deleteMany({ where: { campaignId, date } });
    }
    const data = {
      spend: e.spend,
      impressions: e.impressions,
      clicks: e.clicks,
      visits: e.visits,
      carts: e.carts,
      conversions: e.conversions,
      conversionValue: e.conversionValue,
      costOfSales: e.costOfSales,
    };
    return prisma.adDailyEntry.upsert({
      where: { campaignId_date: { campaignId, date } },
      create: { campaignId, date, ...data },
      update: data,
    });
  });

  await prisma.$transaction(ops);
  return getDiario(campaignId);
}

// ---------------------------------------------------------------------------
// Orçamento mensal (Visão Geral)
// ---------------------------------------------------------------------------

export async function getBudget(
  clientId: string,
  year: number,
  month: number,
): Promise<AdBudgetDTO> {
  const b = await prisma.adBudget.findUnique({
    where: {
      clientId_periodYear_periodMonth: {
        clientId,
        periodYear: year,
        periodMonth: month,
      },
    },
  });
  return toBudgetDTO(b, clientId, year, month);
}

export async function upsertBudget(
  input: BudgetInput,
  userId?: string,
): Promise<AdBudgetDTO> {
  const space = await getActiveSpaceId();
  const b = await prisma.adBudget.upsert({
    where: {
      clientId_periodYear_periodMonth: {
        clientId: input.clientId,
        periodYear: input.periodYear,
        periodMonth: input.periodMonth,
      },
    },
    create: {
      tenantId: TENANT_ID,
      space,
      clientId: input.clientId,
      periodYear: input.periodYear,
      periodMonth: input.periodMonth,
      totalBudget: input.totalBudget,
      facebookBudget: input.facebookBudget,
      googleBudget: input.googleBudget,
      notes: input.notes ?? null,
      createdById: userId ?? null,
    },
    update: {
      totalBudget: input.totalBudget,
      facebookBudget: input.facebookBudget,
      googleBudget: input.googleBudget,
      notes: input.notes ?? null,
    },
  });
  return toBudgetDTO(b, input.clientId, input.periodYear, input.periodMonth);
}

// ---------------------------------------------------------------------------
// Resumo / Visão Geral
// ---------------------------------------------------------------------------

export async function getResumo(
  clientId: string,
  year: number,
  month: number,
): Promise<AdResumoDTO> {
  const [budget, campaigns] = await Promise.all([
    getBudget(clientId, year, month),
    listCampaigns({ clientId, periodYear: year, periodMonth: month }),
  ]);

  const totals = sumMetrics(campaigns.map((c) => c.totals ?? ZERO_METRICS));

  const platforms: AdPlatformSummary[] = (
    ["FACEBOOK", "GOOGLE"] as AdPlatform[]
  ).map((platform) => {
    const list = campaigns.filter((c) => c.platform === platform);
    const ptotals = sumMetrics(list.map((c) => c.totals ?? ZERO_METRICS));
    return {
      platform,
      budget:
        platform === "FACEBOOK" ? budget.facebookBudget : budget.googleBudget,
      campaigns: list.length,
      totals: ptotals,
      kpis: computeKpis(ptotals),
    };
  });

  const remainingBudget = budget.totalBudget - totals.spend;
  const budgetUsedPct =
    budget.totalBudget > 0 ? (totals.spend / budget.totalBudget) * 100 : null;

  return {
    clientId,
    periodYear: year,
    periodMonth: month,
    budget,
    totals,
    kpis: computeKpis(totals),
    platforms,
    campaigns,
    remainingBudget,
    budgetUsedPct,
  };
}

// ---------------------------------------------------------------------------
// Metas (semáforo de performance por cliente)
// ---------------------------------------------------------------------------

function toGoalsDTO(g: AdGoals | null, clientId: string): AdGoalsDTO {
  return {
    clientId,
    ctrBom: g?.ctrBom ?? 0,
    ctrOtimo: g?.ctrOtimo ?? 0,
    cpcBom: g?.cpcBom ?? 0,
    cpcOtimo: g?.cpcOtimo ?? 0,
    cpmBom: g?.cpmBom ?? 0,
    cpmOtimo: g?.cpmOtimo ?? 0,
    cpaBom: g?.cpaBom ?? 0,
    cpaOtimo: g?.cpaOtimo ?? 0,
    notes: g?.notes ?? null,
  };
}

export async function getGoals(clientId: string): Promise<AdGoalsDTO> {
  const g = await prisma.adGoals.findUnique({ where: { clientId } });
  return toGoalsDTO(g, clientId);
}

export async function upsertGoals(
  input: GoalsInput,
  userId?: string,
): Promise<AdGoalsDTO> {
  const space = await getActiveSpaceId();
  const fields = {
    ctrBom: input.ctrBom,
    ctrOtimo: input.ctrOtimo,
    cpcBom: input.cpcBom,
    cpcOtimo: input.cpcOtimo,
    cpmBom: input.cpmBom,
    cpmOtimo: input.cpmOtimo,
    cpaBom: input.cpaBom,
    cpaOtimo: input.cpaOtimo,
    notes: input.notes ?? null,
  };
  const g = await prisma.adGoals.upsert({
    where: { clientId: input.clientId },
    create: {
      tenantId: TENANT_ID,
      space,
      clientId: input.clientId,
      createdById: userId ?? null,
      ...fields,
    },
    update: fields,
  });
  return toGoalsDTO(g, input.clientId);
}

// ---------------------------------------------------------------------------
// Dashboard de Tráfego (panorama do mês) + base do Relatório
// ---------------------------------------------------------------------------

type CampaignTotals = { campaign: AdCampaign; totals: AdMetrics };

/** Agrupa campanhas por uma chave e soma as métricas de cada grupo. */
function buildBreakdown(
  items: CampaignTotals[],
  keyOf: (c: AdCampaign) => string,
  labelOf: (key: string) => string,
): AdBreakdownRow[] {
  const groups = new Map<string, AdMetrics[]>();
  const counts = new Map<string, number>();
  for (const { campaign, totals } of items) {
    const key = keyOf(campaign);
    groups.set(key, [...(groups.get(key) ?? []), totals]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const totals = sumMetrics(list);
      return {
        key,
        label: labelOf(key),
        campaigns: counts.get(key) ?? 0,
        totals,
        kpis: computeKpis(totals),
      };
    })
    .sort((a, b) => b.totals.spend - a.totals.spend);
}

/** Panorama completo do mês: financeiro, KPIs, semáforo e recortes. */
export async function getDashboard(
  clientId: string,
  year: number,
  month: number,
): Promise<AdDashboardDTO> {
  const space = await getActiveSpaceId();
  const [budget, goals, rows] = await Promise.all([
    getBudget(clientId, year, month),
    getGoals(clientId),
    prisma.adCampaign.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        clientId,
        periodYear: year,
        periodMonth: month,
      },
      orderBy: [{ platform: "asc" }, { position: "asc" }],
      include: { ...includeClient, entries: true },
    }),
  ]);

  const items: CampaignTotals[] = rows.map((c) => ({
    campaign: c,
    totals: sumMetrics(c.entries.map(entryMetrics)),
  }));

  const totals = sumMetrics(items.map((i) => i.totals));
  const kpis = computeKpis(totals);

  const byPlatform = buildBreakdown(
    items,
    (c) => c.platform,
    (k) => AD_PLATFORM_LABELS[k as AdPlatform] ?? k,
  );
  const byGroup = buildBreakdown(
    items,
    (c) => c.audienceGroup ?? "__none__",
    (k) => (k === "__none__" ? "Sem grupo" : audienceGroupLabel(k)),
  );
  const byType = buildBreakdown(
    items,
    (c) => c.campaignType ?? "__none__",
    (k) => (k === "__none__" ? "Sem tipo" : k),
  );

  // Evolução diária: soma de todas as campanhas por data do mês.
  const n = daysInMonth(year, month);
  const dayMap = new Map<string, AdDayPoint>();
  for (let d = 1; d <= n; d++) {
    const iso = dateStr(year, month, d);
    dayMap.set(iso, {
      day: d,
      date: iso,
      spend: 0,
      conversionValue: 0,
      conversions: 0,
    });
  }
  for (const c of rows) {
    for (const e of c.entries) {
      const iso = e.date.toISOString().slice(0, 10);
      const point = dayMap.get(iso);
      if (point) {
        point.spend += dec(e.spend);
        point.conversionValue += dec(e.conversionValue);
        point.conversions += e.conversions;
      }
    }
  }

  const remainingBudget = budget.totalBudget - totals.spend;
  const budgetUsedPct =
    budget.totalBudget > 0 ? (totals.spend / budget.totalBudget) * 100 : null;

  return {
    clientId,
    clientName: rows[0]?.client?.companyName ?? null,
    periodYear: year,
    periodMonth: month,
    budget,
    goals,
    totals,
    kpis,
    ratings: rateKpis(kpis, goals),
    byPlatform,
    byGroup,
    byType,
    byDay: [...dayMap.values()],
    campaignCount: rows.length,
    remainingBudget,
    budgetUsedPct,
  };
}
