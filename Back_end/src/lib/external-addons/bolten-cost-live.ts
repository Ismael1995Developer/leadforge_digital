/**
 * Previsto ao vivo do custo Bolten no mês corrente (PR 4D.1; por provider do
 * registry desde o 5B.2.4 — o Bolten é um caso, com o mesmo resultado).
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
import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api-errors";
import { listLinkedClients } from "@backend/lib/integracoes/bolten-link";
import { operationTimeZone } from "@backend/lib/ciclo-vida/repository";
import { asIntegrationPlatform } from "@backend/lib/provedores/platform";
import { getProviderDefinition } from "@backend/lib/provedores/registry";
import { BOLTEN_PROVIDER } from "./bolten-catalog";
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

export function getBoltenCostForecast(
  scope: { tenantId: string; space: string },
  now: Date = new Date(),
  timeZone?: string,
): Promise<BoltenCostForecastReport> {
  return getProviderCostForecast(scope, BOLTEN_PROVIDER, now, timeZone);
}

/**
 * Previsto ao vivo do mês para UM provider do registry (5B.2.4): os add-ons
 * cujo fornecedor é a chave dele (e, com lista fechada, só as `featureKey`
 * dela), dos clientes com conta CONECTADA na plataforma dele. Por usuário e
 * por cliente; os demais modos ficam com a apuração (capacidade/fixo).
 */
export async function getProviderCostForecast(
  scope: { tenantId: string; space: string },
  providerKey: string,
  now: Date = new Date(),
  timeZone?: string,
): Promise<BoltenCostForecastReport> {
  const def = getProviderDefinition(providerKey);
  const platform = def ? asIntegrationPlatform(def.key) : null;
  if (!def || !platform) {
    throw new BadRequestError("Provider desconhecido.");
  }
  const tz = timeZone ?? (await operationTimeZone());
  const month = forecastMonthFor(now, tz);

  const addons = await prisma.externalAddon.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      provider: def.key,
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
    if (def.featureKeys && !def.featureKeys.includes(addon.featureKey)) {
      continue;
    }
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

  const linked = await listLinkedClients(scope, platform);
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
