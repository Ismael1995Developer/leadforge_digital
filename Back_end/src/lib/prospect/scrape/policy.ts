/**
 * Limite de uso por tenant do scraping de prospecção — mesmo molde de
 * `Back_end/src/lib/ai/policy.ts` (kill switch + limite mensal lidos direto do
 * Tenant). Sem tabela de contador nova: o uso do mês é contado via COUNT()
 * em cima de ProspectScrapeJob/ProspectCompany, igual ao que
 * docs/architecture/prospect-ai.md já orienta pro resto do módulo.
 */

import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export interface ProspectScrapePolicy {
  enabled: boolean;
  monthlyJobLimit: number | null;
  monthlyCompanyLimit: number | null;
}

export async function getTenantScrapePolicy(
  tenantId?: string,
): Promise<ProspectScrapePolicy> {
  const id = tenantId ?? (await getCurrentTenantId());
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: {
      prospectScrapeEnabled: true,
      prospectScrapeMonthlyJobLimit: true,
      prospectScrapeMonthlyCompanyLimit: true,
    },
  });
  return {
    enabled: tenant?.prospectScrapeEnabled ?? true,
    monthlyJobLimit: tenant?.prospectScrapeMonthlyJobLimit ?? null,
    monthlyCompanyLimit: tenant?.prospectScrapeMonthlyCompanyLimit ?? null,
  };
}

function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Jobs criados pelo tenant desde o início do mês corrente (qualquer status). */
export async function countTenantJobsThisMonth(
  tenantId: string,
): Promise<number> {
  return prisma.prospectScrapeJob.count({
    where: { tenantId, createdAt: { gte: startOfCurrentMonth() } },
  });
}

/** Empresas coletadas por scraping pelo tenant desde o início do mês corrente. */
export async function countTenantScrapedCompaniesThisMonth(
  tenantId: string,
): Promise<number> {
  return prisma.prospectCompany.count({
    where: {
      tenantId,
      source: "GOOGLE_MAPS_SCRAPER",
      createdAt: { gte: startOfCurrentMonth() },
    },
  });
}

/** Jobs do tenant com claim ativo agora (status PROCESSANDO). */
export async function countTenantJobsInFlight(
  tenantId: string,
): Promise<number> {
  return prisma.prospectScrapeJob.count({
    where: { tenantId, status: "PROCESSANDO" },
  });
}
