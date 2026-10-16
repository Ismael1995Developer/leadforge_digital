/**
 * Rentabilidade de uma assinatura compartilhada (modelo de agência): quanto a
 * LeadForge paga ao fornecedor, quanto da capacidade está em uso, e quanta
 * receita os contratos ativos atribuem a esse recurso.
 *
 * Regras que este módulo materializa:
 *
 * - assinatura com capacidade (Postiz): custo do fornecedor é FIXO no mês;
 *   não cresce por cliente;
 * - nos demais modos (Repasse da Bolten: por usuário ou por projeto) o
 *   fornecedor cobra por unidade em uso, então o custo do mês é a soma dos
 *   custos alocados aos clientes ativos;
 * - o rateio é por unidade de capacidade (`plano / teto`), nunca `plano /
 *   nº de clientes` — senão o custo de cada cliente mudaria a cada cliente novo;
 * - "clientes ativos" exige as DUAS pontas: entitlement comercial ativo (com
 *   contrato assinado) E vínculo operacional vivo com o fornecedor;
 * - receita vem do snapshot congelado no contrato
 *   (`ClientFeatureEntitlement.attributedMonthlyPrice`), nunca do preço atual
 *   do catálogo — o que foi vendido não muda quando a tabela muda.
 */

import { SIGNED_CONTRACT_OR_SITE_PACKAGE } from "./entitlement-origin";
import { prisma } from "@/lib/prisma";
import { listLinkedBoltenClients } from "@/lib/integracoes/bolten-link";
import { getPostizChannelUsage } from "@/lib/social-publications/postiz-usage";
import { PostizProvider } from "@/lib/social-publications/postiz-provider";
import {
  externalAddonAllocatedCost,
  externalAddonEffectiveMargin,
  externalAddonUnitCost,
  externalAddonUtilizationPercent,
} from "./pricing";
import { isBoltenProvider } from "./bolten-catalog";
import type {
  ExternalAddonCapacityMetricsDTO,
  ExternalAddonClientUsageDTO,
} from "./types";

const TENANT_ID = "leadforge";

/** A partir de quando a capacidade merece alerta na tela. */
export const NEAR_CAPACITY_THRESHOLD_PERCENT = 80;

function decimal(value: { toString(): string } | number): number {
  return Number(value);
}

export interface CapacityUsageRow {
  clientId: string;
  clientName: string;
  channelsUsed: number;
}

/**
 * De onde vem o consumo de cada provedor. Postiz mede canais configurados;
 * outro fornecedor entra aqui em vez de espalhar regra pelo módulo.
 *
 * Bolten: a API não informa usuários nem ferramentas em uso. O consumo é o
 * CONTRATADO (`quantity` dos entitlements: usuários no CRM, 1 por projeto nas
 * demais), e só de quem tem projeto vinculado — a ponta operacional.
 */
async function resolveUsage(
  provider: string,
  scope: { tenantId: string; space: string },
  contractedUnits: ReadonlyMap<string, number>,
): Promise<CapacityUsageRow[]> {
  if (isPostiz(provider)) return getPostizChannelUsage(scope);
  if (isBoltenProvider(provider)) {
    const linked = await listLinkedBoltenClients(scope);
    return linked.map((client) => ({
      ...client,
      channelsUsed: contractedUnits.get(client.clientId) ?? 0,
    }));
  }
  return [];
}

function isPostiz(provider: string): boolean {
  return provider.trim().toLowerCase() === "postiz";
}

/**
 * Credencial do fornecedor no servidor — booleano local, sem rede e sem
 * expor a chave. `null` para fornecedor cuja credencial a LeadForge não
 * gerencia (aí a pergunta não se aplica). A Bolten fica `null` por ora: o
 * botão "Testar conexão" do painel chama o teste da Postiz.
 */
function credentialConfiguredFor(provider: string): boolean | null {
  return isPostiz(provider) ? new PostizProvider().isConfigured() : null;
}

export async function getExternalAddonCapacityMetrics(
  externalAddonId: string,
  space: string,
  usageOverride?: CapacityUsageRow[],
): Promise<ExternalAddonCapacityMetricsDTO | null> {
  const addon = await prisma.externalAddon.findFirst({
    where: { id: externalAddonId, tenantId: TENANT_ID, space },
  });
  if (!addon) return null;

  const scope = { tenantId: TENANT_ID, space };
  // Só contrato ASSINADO e vivo concede acesso — cancelado/rascunho não
  // entra em cliente ativo nem em receita.
  const entitlements = await prisma.clientFeatureEntitlement.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      externalAddonId,
      active: true,
      client: { deletedAt: null },
      AND: [SIGNED_CONTRACT_OR_SITE_PACKAGE],
    },
    select: {
      clientId: true,
      quantity: true,
      attributedMonthlyPrice: true,
    },
  });
  const contractedUnits = new Map<string, number>();
  for (const row of entitlements) {
    contractedUnits.set(
      row.clientId,
      (contractedUnits.get(row.clientId) ?? 0) + decimal(row.quantity),
    );
  }
  const usage =
    usageOverride ??
    (await resolveUsage(addon.provider, scope, contractedUnits));

  const costBRL = decimal(addon.costAmount) * decimal(addon.exchangeRateToBRL);
  const capacity = {
    costBillingMode: addon.costBillingMode,
    capacityUnits: addon.capacityUnits,
  };
  const unitCostBRL = externalAddonUnitCost(costBRL, capacity);

  // Receita por cliente: um cliente pode ter mais de uma origem do mesmo
  // recurso (serviço + combo); a receita atribuída soma, o cliente conta uma vez.
  const revenueByClient = new Map<string, number | null>();
  let entitlementsWithoutRevenue = 0;
  for (const row of entitlements) {
    const current = revenueByClient.get(row.clientId) ?? null;
    if (row.attributedMonthlyPrice == null) {
      entitlementsWithoutRevenue += 1;
      if (!revenueByClient.has(row.clientId)) {
        revenueByClient.set(row.clientId, null);
      }
      continue;
    }
    revenueByClient.set(
      row.clientId,
      (current ?? 0) + decimal(row.attributedMonthlyPrice),
    );
  }

  const usageByClient = new Map(usage.map((row) => [row.clientId, row]));

  // Cliente ativo = comercial ativo E operacionalmente vinculado.
  const activeClientIds = [...revenueByClient.keys()].filter((clientId) =>
    usageByClient.has(clientId),
  );

  const clients: ExternalAddonClientUsageDTO[] = activeClientIds
    .map((clientId) => {
      const row = usageByClient.get(clientId)!;
      return {
        clientId,
        clientName: row.clientName,
        channelsUsed: row.channelsUsed,
        allocatedCost:
          row.channelsUsed > 0
            ? externalAddonAllocatedCost(costBRL, capacity, row.channelsUsed)
            : 0,
        attributedRevenue: revenueByClient.get(clientId) ?? null,
      };
    })
    .sort((a, b) => b.channelsUsed - a.channelsUsed);

  const usedUnits = clients.reduce(
    (total, client) => total + client.channelsUsed,
    0,
  );
  const addonRevenue =
    Math.round(
      (clients.reduce(
        (total, client) => total + (client.attributedRevenue ?? 0),
        0,
      ) +
        Number.EPSILON) *
        100,
    ) / 100;

  // Com capacidade o fornecedor cobra o plano cheio, use-se ou não; nos
  // demais modos cobra por unidade em uso (soma dos custos alocados).
  const supplierCostBRL =
    Math.round(
      ((capacity.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY"
        ? costBRL
        : clients.reduce((total, client) => total + client.allocatedCost, 0)) +
        Number.EPSILON) *
        100,
    ) / 100;

  const utilizationPercent = externalAddonUtilizationPercent(
    usedUnits,
    addon.capacityUnits,
  );
  const { grossProfit, effectiveMarginPercent } = externalAddonEffectiveMargin(
    addonRevenue,
    supplierCostBRL,
  );

  return {
    externalAddonId: addon.id,
    provider: addon.provider,
    planName: addon.planName,
    commercialName: addon.commercialName,
    costAmount: decimal(addon.costAmount),
    costCurrency: addon.costCurrency,
    exchangeRateToBRL: decimal(addon.exchangeRateToBRL),
    costBRL: supplierCostBRL,
    capacityUnits: addon.capacityUnits,
    capacityUnit: addon.capacityUnit,
    unitCostBRL,
    usedUnits,
    availableUnits:
      addon.capacityUnits == null
        ? null
        : Math.max(0, addon.capacityUnits - usedUnits),
    utilizationPercent,
    nearCapacity: utilizationPercent >= NEAR_CAPACITY_THRESHOLD_PERCENT,
    overCapacity:
      addon.capacityUnits != null && usedUnits > addon.capacityUnits,
    activeClientCount: clients.length,
    addonRevenue,
    grossProfit,
    effectiveMarginPercent,
    entitlementsWithoutRevenue,
    credentialConfigured: credentialConfiguredFor(addon.provider),
    clients,
  };
}

/** Todos os recursos com teto de capacidade configurado. */
export async function listCapacityAddonMetrics(
  space: string,
): Promise<ExternalAddonCapacityMetricsDTO[]> {
  const addons = await prisma.externalAddon.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
    },
    orderBy: [{ active: "desc" }, { commercialName: "asc" }],
    select: { id: true },
  });
  const metrics = await Promise.all(
    addons.map((addon) => getExternalAddonCapacityMetrics(addon.id, space)),
  );
  return metrics.filter((row): row is ExternalAddonCapacityMetricsDTO =>
    Boolean(row),
  );
}
