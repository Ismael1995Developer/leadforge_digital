/**
 * Previsto ao vivo do custo Bolten no mês corrente (PR 4D.1).
 *
 * SOMENTE LEITURA: lê add-ons, entitlements e vínculos do tenant/espaço e
 * devolve números. Não grava nada, não cria conta a pagar, não chama a API da
 * Bolten e não toca no lucro realizado. A matemática está em
 * `bolten-cost-forecast.ts` (pura); aqui só se monta a entrada.
 *
 * Mesma regra de "cliente ativo" de `capacity-metrics.ts`: entitlement
 * comercial vivo (contrato SIGNED) E vínculo operacional vivo com projeto
 * Bolten.
 */

import { SIGNED_CONTRACT_OR_SITE_PACKAGE } from "./entitlement-origin";
import { prisma } from "@/lib/prisma";
import { listLinkedBoltenClients } from "@/lib/integracoes/bolten-link";
import { operationTimeZone } from "@/lib/ciclo-vida/repository";
import { BOLTEN_PROVIDER, isBoltenFeatureKey } from "./bolten-catalog";
import { externalAddonUnitCost } from "./pricing";
import {
  computeBoltenCostForecast,
  forecastMonthFor,
  type BoltenCostForecast,
  type ForecastEntitlementInput,
  type ForecastToolInput,
} from "./bolten-cost-forecast";

export interface BoltenCostForecastReport extends BoltenCostForecast {
  /** Contratos de origem por cliente — o "plano" contratado, quando houver. */
  contractTitlesByClient: Record<string, string[]>;
}

export async function getBoltenCostForecast(
  scope: { tenantId: string; space: string },
  now: Date = new Date(),
  timeZone?: string,
): Promise<BoltenCostForecastReport> {
  const tz = timeZone ?? (await operationTimeZone());
  const month = forecastMonthFor(now, tz);

  const addons = await prisma.externalAddon.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      provider: BOLTEN_PROVIDER,
    },
    select: {
      id: true,
      featureKey: true,
      commercialName: true,
      costAmount: true,
      exchangeRateToBRL: true,
      costBillingMode: true,
      capacityUnits: true,
    },
  });

  const tools: ForecastToolInput[] = [];
  const addonIds: string[] = [];
  for (const addon of addons) {
    if (!isBoltenFeatureKey(addon.featureKey)) continue;
    if (
      addon.costBillingMode !== "PER_UNIT_MONTHLY" &&
      addon.costBillingMode !== "PER_CLIENT_MONTHLY"
    ) {
      continue;
    }
    addonIds.push(addon.id);
    tools.push({
      featureKey: addon.featureKey,
      commercialName: addon.commercialName,
      billingMode: addon.costBillingMode,
      unitCostBRL: externalAddonUnitCost(
        Number(addon.costAmount) * Number(addon.exchangeRateToBRL),
        {
          costBillingMode: addon.costBillingMode,
          capacityUnits: addon.capacityUnits,
        },
      ),
    });
  }
  if (addonIds.length === 0) {
    return {
      ...computeBoltenCostForecast({
        month,
        timeZone: tz,
        tools,
        entitlements: [],
      }),
      contractTitlesByClient: {},
    };
  }

  const linked = await listLinkedBoltenClients(scope);
  const linkedIds = new Set(linked.map((client) => client.clientId));

  // Vigência que toca o mês: começou antes do fim do mês e ainda estava em
  // vigor (sem fim, ou fim em/depois do 1º dia). Só contrato assinado e vivo.
  const monthStart = new Date(`${month.competencia}-01T00:00:00Z`);
  monthStart.setUTCDate(monthStart.getUTCDate() - 1); // folga de fuso (UTC−3)
  const monthEnd = new Date(Date.UTC(month.year, month.month, 1, 12, 0, 0));
  const rows = await prisma.clientFeatureEntitlement.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      externalAddonId: { in: addonIds },
      clientId: { in: [...linkedIds] },
      client: { deletedAt: null },
      AND: [SIGNED_CONTRACT_OR_SITE_PACKAGE],
      startedAt: { lt: monthEnd },
      OR: [{ active: true, endedAt: null }, { endedAt: { gte: monthStart } }],
    },
    select: {
      clientId: true,
      featureKey: true,
      quantity: true,
      startedAt: true,
      endedAt: true,
      attributedMonthlyPrice: true,
      client: { select: { companyName: true } },
      contract: { select: { title: true } },
    },
  });

  const entitlements: ForecastEntitlementInput[] = rows.map((row) => ({
    clientId: row.clientId,
    clientName: row.client.companyName,
    featureKey: row.featureKey,
    quantity: Number(row.quantity),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    attributedMonthlyPrice:
      row.attributedMonthlyPrice === null
        ? null
        : Number(row.attributedMonthlyPrice),
  }));

  const contractTitlesByClient: Record<string, string[]> = {};
  for (const row of rows) {
    const titles = (contractTitlesByClient[row.clientId] ??= []);
    const title = row.contract?.title ?? "Compra pelo site";
    if (!titles.includes(title)) titles.push(title);
  }

  return {
    ...computeBoltenCostForecast({
      month,
      timeZone: tz,
      tools,
      entitlements,
    }),
    contractTitlesByClient,
  };
}
