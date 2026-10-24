/**
 * LeadForge Precifica — Fase 4: versionamento de preço + recálculo automático
 * (§8-10). Cada mudança real de min/ideal/premium grava uma ServicePriceVersion
 * e avança Service.priceVersion; propostas/contratos já emitidos NÃO são
 * afetados — eles já congelam seu próprio snapshot em calculationSnapshot
 * (ver lib/propostas/repository.ts). Server-only (usa prisma).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { simulate } from "./simulacao";
import type { ServicePriceVersionDTO } from "./catalogo-types";

import { resolvePricingTenantId } from "./tenant";

/** Ver `activePricingTenant` em repository.ts — mesma regra, mesmo par de portas. */
async function activePricingTenant(tenantOverride?: string): Promise<string> {
  return tenantOverride ?? (await resolvePricingTenantId());
}

function dec(d: Prisma.Decimal): number {
  return Number(d);
}

export interface PriceTriple {
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
}

export type PriceVersionReason = "manual" | "recalculo-automatico";

/**
 * Grava uma nova versão de preço SE ela difere da última já registrada.
 * Assume que `Service.minPrice/idealPrice/premiumPrice` JÁ foram persistidos
 * por quem chama (ex.: createService/updateService) — esta função só cuida
 * do histórico + do contador `priceVersion`. Retorna se de fato gravou.
 */
export async function recordPriceVersion(
  serviceId: string,
  next: PriceTriple,
  baseCostPerHour: number,
  reason: PriceVersionReason,
  userId?: string,
): Promise<boolean> {
  const last = await prisma.servicePriceVersion.findFirst({
    where: { serviceId },
    orderBy: { version: "desc" },
  });
  const changed =
    !last ||
    dec(last.minPrice) !== next.minPrice ||
    dec(last.idealPrice) !== next.idealPrice ||
    dec(last.premiumPrice) !== next.premiumPrice;
  if (!changed) return false;

  // O tenant da versão é o do PRÓPRIO serviço, lido do banco — não da
  // sessão. Esta função roda também pelo cron de recálculo, sem usuário, e
  // uma versão de preço pertence ao serviço, não a quem disparou o cálculo.
  const servico = await prisma.service.findUniqueOrThrow({
    where: { id: serviceId },
    select: { tenantId: true },
  });
  const tenantId = servico.tenantId;

  const nextVersion = (last?.version ?? 0) + 1;
  await prisma.$transaction([
    prisma.service.update({
      where: { id: serviceId },
      data: { priceVersion: nextVersion },
    }),
    prisma.servicePriceVersion.create({
      data: {
        tenantId,
        serviceId,
        version: nextVersion,
        minPrice: next.minPrice,
        idealPrice: next.idealPrice,
        premiumPrice: next.premiumPrice,
        baseCostPerHour,
        reason,
        createdById: userId ?? null,
      },
    }),
  ]);
  return true;
}

/**
 * Recalcula e persiste o preço de UM serviço a partir do motor oficial,
 * re-executando `simulate()` com os dados salvos do serviço (mesma lógica da
 * simulação manual). Não roda para serviço sem dados do motor (sem horas
 * padrão nem componentes) nem inativo/excluído. Retorna se o preço mudou.
 */
export async function recalculateServicePrice(
  serviceId: string,
  spaceOverride?: string,
): Promise<boolean> {
  const service = await prisma.service.findFirst({
    where: { id: serviceId, active: true, deletedAt: null },
    select: { id: true, defaultHours: true },
  });
  if (!service) return false;

  const componentCount = await prisma.serviceComponent.count({
    where: { serviceId },
  });
  const hours = service.defaultHours ? Number(service.defaultHours) : 0;
  if (hours <= 0 && componentCount === 0) return false;

  const result = await simulate({ serviceId }, spaceOverride);
  const next: PriceTriple = {
    minPrice: result.prices.minimo,
    idealPrice: result.prices.recomendado,
    premiumPrice: result.prices.premium,
  };
  await prisma.service.update({
    where: { id: serviceId },
    data: {
      minPrice: next.minPrice,
      idealPrice: next.idealPrice,
      premiumPrice: next.premiumPrice,
    },
  });
  return recordPriceVersion(
    serviceId,
    next,
    result.context.baseCostPerHour,
    "recalculo-automatico",
  );
}

/**
 * Recalcula todos os serviços ativos DO ESPAÇO ATIVO (ajuste 2026-07-22:
 * cada aba é um sistema independente — parâmetros e custo por hora são por
 * espaço, então recalcular um serviço de outro espaço usaria contexto
 * errado). Usado pelo cron mensal e disponível para acionamento manual.
 * Erros por serviço (ex.: sem custo/hora calculado) não interrompem os
 * demais.
 */
export async function recalculateAllPrices(
  spaceOverride?: string,
  tenantOverride?: string,
): Promise<{
  checked: number;
  changed: number;
  errors: number;
}> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await activePricingTenant(tenantOverride);
  const services = await prisma.service.findMany({
    where: { tenantId, space, active: true, deletedAt: null },
    select: { id: true },
  });

  let changed = 0;
  let errors = 0;
  for (const s of services) {
    try {
      if (await recalculateServicePrice(s.id, space)) changed++;
    } catch {
      errors++;
    }
  }
  return { checked: services.length, changed, errors };
}

/** Página do histórico de versões de preço (Configurações → Precificação). */
export interface PriceVersionPageDTO {
  versions: ServicePriceVersionDTO[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Histórico de versões de preço DO ESPAÇO ATIVO, paginado (mais recentes
 * primeiro). `page` é 1-based; `total` permite a UI montar o paginador.
 */
export async function listAllPriceVersions(
  page = 1,
  pageSize = 20,
): Promise<PriceVersionPageDTO> {
  const space = await getActiveSpaceId();
  // Só o painel lista histórico (rota `requireTenantAdmin`).
  const tenantId = await activePricingTenant();
  const where = { tenantId, service: { space } };
  const [total, rows] = await Promise.all([
    prisma.servicePriceVersion.count({ where }),
    prisma.servicePriceVersion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { service: { select: { name: true } } },
    }),
  ]);
  const versions = rows.map((v) => ({
    id: v.id,
    serviceId: v.serviceId,
    serviceName: v.service.name,
    version: v.version,
    minPrice: dec(v.minPrice),
    idealPrice: dec(v.idealPrice),
    premiumPrice: dec(v.premiumPrice),
    baseCostPerHour: dec(v.baseCostPerHour),
    reason: v.reason,
    createdAt: v.createdAt.toISOString(),
  }));
  return { versions, total, page, pageSize };
}
