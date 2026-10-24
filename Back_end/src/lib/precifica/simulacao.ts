/**
 * LeadForge Precifica — Fase 3: resolução da simulação. Busca no banco o
 * contexto (settings, custo/hora, complexidade, SLA e, se houver, os defaults
 * do serviço) e chama o motor puro (motor.ts). Área técnica vem da tabela fixa
 * (areas-tecnicas.ts). Server-only (usa prisma). Ver memory leadforge-precifica.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { computeCostPerHour, getPricingSettings } from "./repository";
import { getTechnicalArea } from "./areas-tecnicas";
import { getComplexityProfile } from "./complexidade";
import {
  computeQuote,
  computeTraffic,
  type QuoteContext,
  type QuoteResult,
  type QuoteComponentInput,
  type PriceTier,
  type RoundingMode,
  type TrafficResult,
} from "./motor";
import type { SimulationInput } from "./simulacao-schema";
import {
  calculateIncludedExternalAddonCost,
  calculateServiceIncludedExternalAddonCost,
} from "@backend/lib/external-addons/repository";

// Reexportado por compatibilidade — o schema puro vive em ./simulacao-schema
// (sem depender de ./repository/prisma), pra quem só precisa validar o
// payload poder importar sem herdar a cadeia server-only deste arquivo. Ver
// comentário daquele arquivo.
export { simulationSchema, type SimulationInput } from "./simulacao-schema";

import { resolvePricingTenantId } from "./tenant";

/** Ver `activePricingTenant` em repository.ts — mesma regra. */
async function activePricingTenant(tenantOverride?: string): Promise<string> {
  return tenantOverride ?? (await resolvePricingTenantId());
}

export interface SimulationResult extends QuoteResult {
  clientName: string | null;
  serviceName: string | null;
  traffic: TrafficResult | null;
  deadline: {
    requestedDays: number | null;
    minimumDeliveryDays: number | null;
    tooShort: boolean;
    slaRequiresApproval: boolean;
  };
  context: {
    areaName: string | null;
    complexityName: string | null;
    slaName: string | null;
    /** Custo-base/hora usado no cálculo. Sempre preenchido aqui: o histórico
     *  de preço (`recordPriceVersion`) grava este snapshot. Quem REDIGE para
     *  o navegador é a rota — ver `redactCostContext`. */
    baseCostPerHour: number;
  };
}

export async function simulate(
  input: SimulationInput,
  // Espaço explícito para execuções fora do request do painel (cron/rotinas
  // em lote) — no painel fica ausente e o espaço ativo do cookie manda.
  spaceOverride?: string,
  tenantOverride?: string,
): Promise<SimulationResult> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await activePricingTenant(tenantOverride);
  const [settings, cost] = await Promise.all([
    getPricingSettings(space),
    computeCostPerHour(space, tenantId),
  ]);

  if (cost.baseCostPerHour == null || cost.baseCostPerHour <= 0) {
    throw new BadRequestError(
      "Sem custo por hora calculado. Cadastre as despesas compartilhadas e as " +
        "horas produtivas em Configurações → Precificação.",
    );
  }

  let service: {
    name: string;
    defaultHours: number | null;
    technicalAreaId: string | null;
    complexityId: string | null;
    slaId: string | null;
    directCosts: number | null;
    minimumDeliveryDays: number | null;
  } | null = null;
  if (input.serviceId) {
    const s = await prisma.service.findFirst({
      where: {
        id: input.serviceId,
        tenantId,
        space,
        deletedAt: null,
      },
      select: {
        name: true,
        defaultHours: true,
        technicalAreaId: true,
        complexityId: true,
        slaId: true,
        directCosts: true,
        minimumDeliveryDays: true,
      },
    });
    if (!s) throw new BadRequestError("Serviço não encontrado.");
    service = {
      name: s.name,
      defaultHours: s.defaultHours ? Number(s.defaultHours) : null,
      technicalAreaId: s.technicalAreaId,
      complexityId: s.complexityId,
      slaId: s.slaId,
      directCosts: s.directCosts ? Number(s.directCosts) : null,
      minimumDeliveryDays: s.minimumDeliveryDays,
    };
  }

  const technicalAreaId =
    input.technicalAreaId ?? service?.technicalAreaId ?? undefined;
  const complexityId = input.complexityId ?? service?.complexityId ?? undefined;
  const slaId = input.slaId ?? service?.slaId ?? undefined;
  const directCosts = input.directCosts ?? service?.directCosts ?? 0;
  const includedExternalCost = input.externalAddons
    ? await calculateIncludedExternalAddonCost(input.externalAddons, space)
    : input.serviceId
      ? await calculateServiceIncludedExternalAddonCost(input.serviceId, space)
      : 0;

  const area = technicalAreaId ? getTechnicalArea(technicalAreaId) : undefined;

  // Componentes (§4/§6): do payload (form ainda sem serviço salvo) ou, na
  // falta deles, os já salvos no serviço. Cada um usa a PRÓPRIA área técnica
  // quando definida; sem área própria, cai na área principal do serviço.
  type RawComponent = {
    kind: string;
    hours: number | null;
    unitPrice: number | null;
    quantity: number;
    technicalAreaId: string | null;
  };
  let rawComponents: RawComponent[] = [];
  if (input.components && input.components.length > 0) {
    rawComponents = input.components.map((c) => ({
      kind: c.kind,
      hours: c.hours ?? null,
      unitPrice: c.unitPrice ?? null,
      quantity: c.quantity ?? 1,
      technicalAreaId: c.technicalAreaId ?? null,
    }));
  } else if (input.serviceId) {
    const rows = await prisma.serviceComponent.findMany({
      where: { serviceId: input.serviceId },
      select: {
        kind: true,
        hours: true,
        unitPrice: true,
        defaultQuantity: true,
        technicalAreaId: true,
      },
    });
    rawComponents = rows.map((c) => ({
      kind: c.kind,
      hours: c.hours != null ? Number(c.hours) : null,
      unitPrice: c.unitPrice != null ? Number(c.unitPrice) : null,
      quantity: c.defaultQuantity,
      technicalAreaId: c.technicalAreaId,
    }));
  }
  const resolvedComponents: QuoteComponentInput[] | undefined =
    rawComponents.length > 0
      ? rawComponents.map((c) => {
          const compArea = c.technicalAreaId
            ? getTechnicalArea(c.technicalAreaId)
            : undefined;
          return {
            kind: c.kind as QuoteComponentInput["kind"],
            hours: c.hours ?? undefined,
            unitPrice: c.unitPrice ?? undefined,
            quantity: c.quantity,
            areaFactor: compArea?.factor ?? area?.factor ?? 1,
          };
        })
      : undefined;
  const hasComponents = Boolean(resolvedComponents?.length);

  const hours = input.hours ?? service?.defaultHours ?? 0;
  if (!hasComponents && hours <= 0) {
    throw new BadRequestError(
      "Informe as horas estimadas (o serviço não tem horas padrão).",
    );
  }

  const complexity = complexityId
    ? getComplexityProfile(complexityId)
    : undefined;

  const [sla, client] = await Promise.all([
    slaId
      ? prisma.slaProfile.findFirst({
          where: { id: slaId, tenantId, deletedAt: null },
          select: { name: true, additionalPct: true, requiresApproval: true },
        })
      : null,
    input.clientId
      ? prisma.client.findFirst({
          where: { id: input.clientId, tenantId, deletedAt: null },
          select: { companyName: true },
        })
      : null,
  ]);

  const ctx: QuoteContext = {
    baseCostPerHour: cost.baseCostPerHour,
    areaFactor: area?.factor ?? 1,
    complexityMultiplier: complexity?.multiplier ?? 1,
    slaPct: sla ? Number(sla.additionalPct) : 0,
    operationalReserve: settings.operationalReserve,
    defaultMargin: settings.defaultMargin,
    minimumMargin: settings.minimumMargin,
    taxRate: settings.defaultTaxRate,
    commission: settings.defaultCommission,
    roundingMode: settings.roundingMode as RoundingMode,
  };

  const result = computeQuote(ctx, {
    hours,
    directCosts,
    thirdPartyCosts: (input.thirdPartyCosts ?? 0) + includedExternalCost,
    discount: input.discount,
    selectedTier: (input.selectedTier ?? "recomendado") as PriceTier,
    components: resolvedComponents,
  });

  const traffic = input.traffic ? computeTraffic(result, input.traffic) : null;

  const minimumDeliveryDays = service?.minimumDeliveryDays ?? null;
  const requestedDays = input.requestedDays ?? null;
  const tooShort =
    requestedDays != null &&
    minimumDeliveryDays != null &&
    requestedDays < minimumDeliveryDays;
  const slaRequiresApproval = sla?.requiresApproval ?? false;

  return {
    ...result,
    requiresApproval:
      result.requiresApproval || slaRequiresApproval || tooShort,
    clientName: client?.companyName ?? null,
    serviceName: service?.name ?? null,
    traffic,
    deadline: {
      requestedDays,
      minimumDeliveryDays,
      tooShort,
      slaRequiresApproval,
    },
    context: {
      areaName: area?.name ?? null,
      complexityName: complexity?.name ?? null,

      slaName: sla?.name ?? null,
      baseCostPerHour: cost.baseCostPerHour,
    },
  };
}
