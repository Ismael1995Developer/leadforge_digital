/**
 * LeadForge Precifica — Fase 5: Dashboard de precificação (tela 1) + indicadores
 * (§27) e rentabilidade real (previsto × realizado). Server-only (usa prisma).
 * Ver memory leadforge-precifica.
 */

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getPricingSettings, computeCostPerHour } from "./repository";
import { canSeeFinanceSensitive } from "@backend/lib/financeiro/authz";
import type { QuoteCalculationSnapshot } from "@backend/lib/propostas/types";
import type { ProposalItem } from "@backend/lib/propostas/types";

import { resolvePricingTenantId } from "./tenant";

/** Ver `activePricingTenant` em repository.ts — mesma regra. */
async function activePricingTenant(tenantOverride?: string): Promise<string> {
  return tenantOverride ?? (await resolvePricingTenantId());
}

export interface PricingDashboardDTO {
  // Indicadores gerais (§27)
  proposalCount: number;
  totalProposed: number;
  averageTicket: number;
  averageMargin: number | null; // média da margem prevista (fração)
  belowStandardMargin: number; // propostas abaixo da margem padrão
  pendingApproval: number; // aguardando aprovação
  /** Custo-base por hora. NULO para quem não pode ver remuneração: ele é
   *  `monthlyOperationalCost ÷ horas produtivas`, e aquele total embute a
   *  folha — entregá-lo permite inferir salário por diferença no tempo. */
  currentCostPerHour: number | null;
  /** Gasto recorrente mensal da empresa. NULO pelo mesmo motivo: a folha
   *  está dentro dele. Nulo, nunca zero — zero seria informação falsa. */
  monthlyOperationalCost: number | null;
  /** `true` quando os dois acima vieram nulos por falta de permissão. */
  costRestricted: boolean;
  recurringRevenue: number; // receita recorrente estimada (aceitas)
  setupRevenue: number; // setup/avulso estimado (aceitas)
  topServices: { name: string; count: number }[];
  // Rentabilidade real (previsto × realizado)
  profitability: {
    withActuals: number;
    plannedCostTotal: number;
    realizedCostTotal: number;
    plannedMarginAvg: number | null;
    realizedMarginAvg: number | null;
  };
  byClient: {
    clientName: string;
    revenue: number;
    realizedCost: number | null;
    margin: number | null;
  }[];
}

function num(d: unknown): number {
  return d == null ? 0 : Number(d);
}

/** Margem realizada a partir do custo real, no mesmo molde do motor (§17.7). */
function realizedMargin(
  snap: QuoteCalculationSnapshot,
  realizedHours: number,
  realizedCost: number,
  revenue: number,
): number | null {
  if (revenue <= 0) return null;
  const actualCost = realizedHours * snap.hourlyCost + realizedCost;
  // SLA só está embutido no preço quando o tier vendido foi o premium.
  const slaFactor = snap.selectedTier === "premium" ? 1 + snap.slaPct : 1;
  const priceBeforeSla = revenue / slaFactor;
  if (priceBeforeSla <= 0) return null;
  return (
    1 -
    snap.taxRate -
    snap.commission -
    (snap.financialFee ?? 0) -
    actualCost / priceBeforeSla
  );
}

export async function getPricingDashboard(): Promise<PricingDashboardDTO> {
  // O custo operacional soma TODAS as despesas recorrentes da empresa —
  // inclusive a folha. Entregá-lo a quem não pode ver remuneração permite
  // inferir salário pela variação entre dois períodos (uma contratação move o
  // número). A conta não muda; só quem a recebe.
  const podeVerCusto = await canSeeFinanceSensitive();
  const space = await getActiveSpaceId();
  const tenantId = await activePricingTenant();
  const [settings, cost, proposals] = await Promise.all([
    getPricingSettings(),
    computeCostPerHour(),
    prisma.proposal.findMany({
      where: { tenantId, space, deletedAt: null },
      select: {
        total: true,
        status: true,
        requiresApproval: true,
        approvedAt: true,
        calculationSnapshot: true,
        realizedHours: true,
        realizedCost: true,
        items: true,
        client: { select: { companyName: true } },
      },
    }),
  ]);

  const notRejected = proposals.filter((p) => p.status !== "REJECTED");
  const totalProposed = notRejected.reduce((s, p) => s + num(p.total), 0);
  const ticketBase = notRejected.filter((p) => num(p.total) > 0);
  const averageTicket =
    ticketBase.length > 0 ? totalProposed / ticketBase.length : 0;

  // Snapshots para margem prevista.
  const margins: number[] = [];
  let belowStandardMargin = 0;
  let pendingApproval = 0;
  const serviceCount = new Map<string, number>();
  let recurringRevenue = 0;
  let setupRevenue = 0;

  // Rentabilidade
  let withActuals = 0;
  let plannedCostTotal = 0;
  let realizedCostTotal = 0;
  const plannedMargins: number[] = [];
  const realizedMargins: number[] = [];
  const byClientMap = new Map<
    string,
    { revenue: number; realizedCost: number; hasActuals: boolean }
  >();

  for (const p of proposals) {
    if (p.requiresApproval && !p.approvedAt) pendingApproval += 1;

    const snap = p.calculationSnapshot as QuoteCalculationSnapshot | null;
    if (snap) {
      margins.push(snap.effectiveMargin);
      if (snap.effectiveMargin < settings.defaultMargin)
        belowStandardMargin += 1;
    }

    const items = Array.isArray(p.items)
      ? (p.items as unknown as ProposalItem[])
      : [];
    for (const it of items) {
      serviceCount.set(it.name, (serviceCount.get(it.name) ?? 0) + 1);
    }
    // Receita recorrente/setup só das aceitas.
    if (p.status === "ACCEPTED") {
      for (const it of items) {
        const recurring =
          it.billingType === "RECURRING" || Boolean(it.recurrence);
        if (recurring) recurringRevenue += it.price;
        else setupRevenue += it.price;
        if (recurring && it.setupPrice) setupRevenue += it.setupPrice;
      }
    }

    // Rentabilidade real.
    const revenue = num(p.total);
    const clientName = p.client?.companyName ?? "Sem cliente";
    const entry = byClientMap.get(clientName) ?? {
      revenue: 0,
      realizedCost: 0,
      hasActuals: false,
    };
    entry.revenue += revenue;
    if (p.realizedHours != null && snap) {
      withActuals += 1;
      const rHours = num(p.realizedHours);
      const rCost = num(p.realizedCost);
      const actualCost = rHours * snap.hourlyCost + rCost;
      plannedCostTotal += snap.totalCost;
      realizedCostTotal += actualCost;
      plannedMargins.push(snap.effectiveMargin);
      const rm = realizedMargin(snap, rHours, rCost, revenue);
      if (rm != null) realizedMargins.push(rm);
      entry.realizedCost += actualCost;
      entry.hasActuals = true;
    }
    byClientMap.set(clientName, entry);
  }

  const avg = (arr: number[]): number | null =>
    arr.length > 0 ? arr.reduce((s, n) => s + n, 0) / arr.length : null;

  const topServices = [...serviceCount.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const byClient = [...byClientMap.entries()]
    .map(([clientName, e]) => ({
      clientName,
      revenue: e.revenue,
      realizedCost: e.hasActuals ? e.realizedCost : null,
      margin:
        e.hasActuals && e.revenue > 0
          ? (e.revenue - e.realizedCost) / e.revenue
          : null,
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);

  return {
    proposalCount: proposals.length,
    totalProposed,
    averageTicket,
    averageMargin: avg(margins),
    belowStandardMargin,
    pendingApproval,
    currentCostPerHour: podeVerCusto ? cost.baseCostPerHour : null,
    monthlyOperationalCost: podeVerCusto ? cost.monthlyOperationalCost : null,
    costRestricted: !podeVerCusto,
    recurringRevenue,
    setupRevenue,
    topServices,
    profitability: {
      withActuals,
      plannedCostTotal,
      realizedCostTotal,
      plannedMarginAvg: avg(plannedMargins),
      realizedMarginAvg: avg(realizedMargins),
    },
    byClient,
  };
}
