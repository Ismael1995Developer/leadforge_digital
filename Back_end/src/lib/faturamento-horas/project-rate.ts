/**
 * Hora de Projeto padrão do espaço, para ESTIMATIVA (planejamento).
 *
 * `PricingSettings.projectHourlyRateCents` e, só na ausência dele, o
 * BillableRate SPACE legado vigente — fallback interno de compatibilidade,
 * nunca exibido como terceiro valor. A Hora de Chamado nunca entra aqui.
 *
 * O fechamento por horas resolve a mesma ordem em lote, por entrada
 * (`collect.ts`), com a hierarquia Task/Contrato/Cliente/Colaborador antes.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { ProjectRateSource } from "@backend/lib/planejamentos/planning-finance";
import { configuredDefaultRateCents } from "./pricing";

type Db = typeof prisma | Prisma.TransactionClient;

export async function resolveProjectDefaultRate(
  db: Db,
  scope: { tenantId: string; space: string },
  at: Date = new Date(),
): Promise<{ cents: number; source: ProjectRateSource } | null> {
  const settings = await db.pricingSettings.findUnique({
    where: {
      tenantId_space: { tenantId: scope.tenantId, space: scope.space },
    },
    select: { projectHourlyRateCents: true },
  });
  const configured = configuredDefaultRateCents(
    settings?.projectHourlyRateCents,
  );
  if (configured != null)
    return { cents: configured, source: "PROJECT_DEFAULT" };

  const legacy = await db.billableRate.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      scope: "SPACE",
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    },
    orderBy: { effectiveFrom: "desc" },
    select: { billableCentsPerHour: true },
  });
  const legacyCents = configuredDefaultRateCents(legacy?.billableCentsPerHour);
  return legacyCents != null ? { cents: legacyCents, source: "SPACE" } : null;
}
