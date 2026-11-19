/**
 * Repositório do módulo Comercial (Serviços & Combos) — PostgreSQL (Prisma).
 * Escopado pelo espaço ativo; soft delete; combos compostos por serviços.
 */

import { prisma } from "@backend/lib/prisma";
import type {
  Prisma,
  Service,
  Combo,
  ServiceComponent,
  ServiceAddon,
  ServiceType,
} from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { computeCostPerHour } from "@backend/lib/precifica/repository";
import { recordPriceVersion } from "@backend/lib/precifica/versioning";
import { simulate } from "@backend/lib/precifica/simulacao";
import {
  computeComboPricing,
  detectConsolidatableComponents,
  type ComboPricingItem,
  type ComboDiscountType as PricingDiscountType,
} from "@backend/lib/precifica/combo-pricing";
import {
  resolveActiveExternalAddonLinks,
  toExternalAddonLinkDTO,
} from "@backend/lib/external-addons/repository";
import { calculateExternalAddonPricing } from "@backend/lib/external-addons/pricing";
import type { ExternalAddonLinkInput } from "@backend/lib/external-addons/types";
import type {
  ServiceDTO,
  ServiceComponentDTO,
  ServiceAddonDTO,
  ComboDTO,
  ChecklistItem,
  ServiceListFilters,
  ComboListFilters,
  ComercialStats,
} from "./types";
import type {
  ServiceCreateInput,
  ServiceUpdateInput,
  ComboCreateInput,
  ComboUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

function toComponentDTO(c: ServiceComponent): ServiceComponentDTO {
  return {
    id: c.id,
    serviceId: c.serviceId,
    name: c.name,
    kind: c.kind,
    hours: dec(c.hours),
    unitPrice: dec(c.unitPrice),
    defaultQuantity: c.defaultQuantity,
    technicalAreaId: c.technicalAreaId,
    consolidatable: c.consolidatable,
    position: c.position,
  };
}

function toAddonDTO(a: ServiceAddon): ServiceAddonDTO {
  return {
    id: a.id,
    serviceId: a.serviceId,
    name: a.name,
    price: dec(a.price),
    hours: dec(a.hours),
    recurring: a.recurring,
    position: a.position,
  };
}

type ServiceWithChildren = Service & {
  components?: ServiceComponent[];
  addons?: ServiceAddon[];
  externalAddons?: ExternalLinkWithAddon[];
};

type ExternalLinkWithAddon = {
  externalAddonId: string;
  saleMode: "INCLUDED" | "OPTIONAL";
  quantity: Prisma.Decimal;
  externalAddon: {
    commercialName: string;
    featureKey: string;
    active: boolean;
  };
};

export function toServiceDTO(s: ServiceWithChildren): ServiceDTO {
  const { components, addons, externalAddons, ...rest } = s;
  return {
    ...rest,
    minPrice: dec(s.minPrice),
    idealPrice: dec(s.idealPrice),
    premiumPrice: dec(s.premiumPrice),
    defaultHours: dec(s.defaultHours),
    directCosts: dec(s.directCosts),
    marketMinPrice: dec(s.marketMinPrice),
    marketAvgPrice: dec(s.marketAvgPrice),
    marketMaxPrice: dec(s.marketMaxPrice),
    checklist: Array.isArray(s.checklist)
      ? (s.checklist as unknown as ChecklistItem[])
      : [],
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    deletedAt: s.deletedAt ? s.deletedAt.toISOString() : null,
    ...(components ? { components: components.map(toComponentDTO) } : {}),
    ...(addons ? { addons: addons.map(toAddonDTO) } : {}),
    ...(externalAddons
      ? { externalAddons: externalAddons.map(toExternalAddonLinkDTO) }
      : {}),
  };
}

type ComboWithServices = Combo & {
  services: {
    quantity: number;
    service: { id: string; name: string };
  }[];
  externalAddons: ExternalLinkWithAddon[];
};

export function toComboDTO(c: ComboWithServices): ComboDTO {
  return {
    ...c,
    minPrice: dec(c.minPrice),
    idealPrice: dec(c.idealPrice),
    premiumPrice: dec(c.premiumPrice),
    setupPrice: dec(c.setupPrice),
    discountValue: dec(c.discountValue),
    services: c.services.map((cs) => ({
      id: cs.service.id,
      name: cs.service.name,
      quantity: cs.quantity,
    })),
    externalAddons: c.externalAddons.map(toExternalAddonLinkDTO),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  };
}

const comboInclude = {
  services: { include: { service: { select: { id: true, name: true } } } },
  externalAddons: {
    include: {
      externalAddon: {
        select: { commercialName: true, featureKey: true, active: true },
      },
    },
  },
} satisfies Prisma.ComboInclude;

/**
 * Resolve as linhas de junção combo↔serviço com quantidade. `items` (com
 * quantidade) tem precedência sobre `serviceIds` (quantidade 1). Filtra os
 * serviços que existem no mesmo espaço.
 */
async function resolveComboItems(
  input: ComboCreateInput | ComboUpdateInput,
  space: string,
): Promise<{ serviceId: string; quantity: number; limits: string | null }[]> {
  const raw =
    input.items && input.items.length > 0
      ? input.items.map((i) => ({
          serviceId: i.serviceId,
          quantity: i.quantity ?? 1,
          limits: i.limits ?? null,
        }))
      : (input.serviceIds ?? []).map((serviceId) => ({
          serviceId,
          quantity: 1,
          limits: null,
        }));
  if (raw.length === 0) return [];
  const valid = await validServiceIds(
    raw.map((r) => r.serviceId),
    space,
  );
  const validSet = new Set(valid);
  return raw.filter((r) => validSet.has(r.serviceId));
}

// ------------------------------ Serviços ------------------------------

/**
 * Deriva o `ServiceType` legado a partir da natureza escolhida — nunca é
 * aceito diretamente do cliente (removido do schema Zod, ver validation.ts).
 * `undefined` quando `nature` não vem no payload (update parcial que não
 * toca nisso): não sobrescreve o `type` já salvo.
 */
function deriveServiceType(
  nature: ServiceCreateInput["nature"],
  recurrence: ServiceCreateInput["recurrence"],
): ServiceType | undefined {
  switch (nature) {
    case "AVULSO":
      return "ONE_OFF";
    case "RECORRENTE":
    case "HIBRIDO":
      return "RECURRING";
    case "PERSONALIZADO":
      return recurrence ? "RECURRING" : "ONE_OFF";
    default:
      return undefined;
  }
}

function toServiceData(input: ServiceCreateInput | ServiceUpdateInput) {
  // Relações são tratadas à parte; checklist vira Json.
  const {
    checklist,
    components: _c,
    addons: _a,
    externalAddons: _externalAddons,
    ...rest
  } = input;
  void _c;
  void _a;
  void _externalAddons;
  const type = deriveServiceType(input.nature, input.recurrence);
  return {
    ...rest,
    ...(type ? { type } : {}),
    ...(checklist !== undefined
      ? { checklist: checklist as unknown as Prisma.InputJsonValue }
      : {}),
  };
}

/** Monta as linhas de componentes/adicionais para create/createMany. */
function componentRows(
  components: NonNullable<ServiceCreateInput["components"]>,
) {
  return components.map((c, i) => ({
    name: c.name,
    kind: c.kind,
    hours: c.hours ?? null,
    unitPrice: c.unitPrice ?? null,
    defaultQuantity: c.defaultQuantity ?? 1,
    technicalAreaId: c.technicalAreaId ?? null,
    consolidatable: c.consolidatable ?? false,
    position: i,
  }));
}

/**
 * Grava uma versão de preço (§8) quando o serviço salvo tem os 3 preços
 * definidos — funciona tanto pro preço manual quanto pro calculado pelo
 * motor (ambos chegam já resolvidos em minPrice/idealPrice/premiumPrice).
 * Nunca bloqueia o save do serviço por falha aqui (histórico é best-effort).
 */
async function maybeRecordPriceVersion(
  dto: ServiceDTO,
  userId?: string,
): Promise<void> {
  if (
    dto.minPrice == null ||
    dto.idealPrice == null ||
    dto.premiumPrice == null
  ) {
    return;
  }
  try {
    const cost = await computeCostPerHour();
    if (cost.baseCostPerHour == null) return;
    await recordPriceVersion(
      dto.id,
      {
        minPrice: dto.minPrice,
        idealPrice: dto.idealPrice,
        premiumPrice: dto.premiumPrice,
      },
      cost.baseCostPerHour,
      "manual",
      userId,
    );
  } catch {
    // best-effort — histórico de preço não pode bloquear o cadastro do serviço
  }
}

function addonRows(addons: NonNullable<ServiceCreateInput["addons"]>) {
  return addons.map((a, i) => ({
    name: a.name,
    price: a.price ?? null,
    hours: a.hours ?? null,
    recurring: a.recurring ?? false,
    position: i,
  }));
}

export async function listServices(
  filters: ServiceListFilters = {},
): Promise<ServiceDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ServiceWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.type) where.type = filters.type;
  if (filters.active !== undefined) where.active = filters.active;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { category: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.service.findMany({
    where,
    orderBy: { name: "asc" },
  });
  return rows.map(toServiceDTO);
}

export async function getService(id: string): Promise<ServiceDTO | null> {
  const space = await getActiveSpaceId();
  const s = await prisma.service.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: {
      components: { orderBy: { position: "asc" } },
      addons: { orderBy: { position: "asc" } },
      externalAddons: {
        include: {
          externalAddon: {
            select: { commercialName: true, featureKey: true, active: true },
          },
        },
      },
    },
  });
  return s ? toServiceDTO(s) : null;
}

/**
 * Quando o serviço nasce com horas/componentes mas sem nenhum preço
 * explícito (ex.: importação em massa, que não passa pelo efeito de
 * simulação em tempo real do form), calcula min/ideal/premium pelo motor
 * antes de gravar — mesmo cálculo que `/api/painel/precifica/simular` faz.
 * Um preço manual (mesmo parcial) sempre tem prioridade e não é sobrescrito.
 * Nunca bloqueia a criação: sem custo/hora configurado ainda em
 * Configurações → Precificação, `simulate` lança e aqui só mantém sem preço,
 * como já era o comportamento.
 */
async function resolvePricesIfMissing(
  input: ServiceCreateInput,
  space: string,
): Promise<ServiceCreateInput> {
  const hasExplicitPrice =
    input.minPrice != null ||
    input.idealPrice != null ||
    input.premiumPrice != null;
  const hasCalcInput =
    (input.defaultHours ?? 0) > 0 || (input.components?.length ?? 0) > 0;
  if (hasExplicitPrice || !hasCalcInput) return input;

  try {
    const result = await simulate(
      {
        hours: input.defaultHours,
        technicalAreaId: input.technicalAreaId,
        complexityId: input.complexityId,
        slaId: input.slaId,
        directCosts: input.directCosts,
        components: input.components?.map((c) => ({
          kind: c.kind,
          hours: c.hours,
          unitPrice: c.unitPrice,
          quantity: c.defaultQuantity,
          technicalAreaId: c.technicalAreaId,
        })),
        externalAddons: input.externalAddons,
      },
      space,
    );
    return {
      ...input,
      minPrice: result.prices.minimo,
      idealPrice: result.prices.recomendado,
      premiumPrice: result.prices.premium,
    };
  } catch {
    return input;
  }
}

export async function createService(
  input: ServiceCreateInput,
  userId?: string,
): Promise<ServiceDTO> {
  const space = await getActiveSpaceId();
  const externalAddons = await resolveActiveExternalAddonLinks(
    input.externalAddons,
    space,
  );
  const resolvedInput = await resolvePricesIfMissing(input, space);
  const s = await prisma.service.create({
    data: {
      ...(toServiceData(resolvedInput) as Prisma.ServiceUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
      ...(resolvedInput.components && resolvedInput.components.length > 0
        ? { components: { create: componentRows(resolvedInput.components) } }
        : {}),
      ...(resolvedInput.addons && resolvedInput.addons.length > 0
        ? { addons: { create: addonRows(resolvedInput.addons) } }
        : {}),
      ...(externalAddons.length > 0
        ? {
            externalAddons: {
              create: externalAddons.map((link) => ({
                tenantId: TENANT_ID,
                space,
                externalAddonId: link.externalAddonId,
                saleMode: link.saleMode,
                quantity: link.quantity ?? 1,
              })),
            },
          }
        : {}),
    },
  });
  const dto = (await getService(s.id)) ?? toServiceDTO(s);
  await maybeRecordPriceVersion(dto, userId);
  return dto;
}

/**
 * Importa serviços em massa (planilha). Pula nomes já existentes no espaço
 * ativo (case-insensitive) em vez de criar duplicado.
 */
export async function importServices(
  items: ServiceCreateInput[],
  userId?: string,
): Promise<{ created: number; skipped: number }> {
  const space = await getActiveSpaceId();
  let created = 0;
  let skipped = 0;

  // Feature-045.8: os nomes já usados saem numa consulta só (antes, uma por
  // item). A comparação continua sem diferenciar maiúsculas, e o nome criado
  // entra no conjunto: item repetido na mesma planilha é pulado, como antes.
  const taken = new Set(
    (
      await prisma.service.findMany({
        where: { tenantId: TENANT_ID, space, deletedAt: null },
        select: { name: true },
      })
    ).map((s) => s.name.toLocaleLowerCase("pt-BR")),
  );
  for (const item of items) {
    const key = item.name.toLocaleLowerCase("pt-BR");
    if (taken.has(key)) {
      skipped++;
      continue;
    }
    await createService(item, userId);
    taken.add(key);
    created++;
  }
  return { created, skipped };
}

export async function updateService(
  id: string,
  input: ServiceUpdateInput,
  userId?: string,
): Promise<ServiceDTO> {
  const space = await getActiveSpaceId();
  const existing = await getService(id);
  if (!existing) throw new NotFoundError("Serviço não encontrado");
  const externalAddons =
    input.externalAddons === undefined
      ? undefined
      : await resolveActiveExternalAddonLinks(
          input.externalAddons,
          space,
          existing.externalAddons?.map((link) => link.externalAddonId) ?? [],
        );

  await prisma.$transaction(async (tx) => {
    await tx.service.update({
      where: { id },
      data: toServiceData(input) as Prisma.ServiceUncheckedUpdateInput,
    });
    // Quando components/addons vêm definidos, substitui o conjunto inteiro.
    if (input.components !== undefined) {
      await tx.serviceComponent.deleteMany({ where: { serviceId: id } });
      if (input.components.length > 0) {
        await tx.serviceComponent.createMany({
          data: componentRows(input.components).map((r) => ({
            ...r,
            serviceId: id,
          })),
        });
      }
    }
    if (input.addons !== undefined) {
      await tx.serviceAddon.deleteMany({ where: { serviceId: id } });
      if (input.addons.length > 0) {
        await tx.serviceAddon.createMany({
          data: addonRows(input.addons).map((r) => ({ ...r, serviceId: id })),
        });
      }
    }
    if (externalAddons !== undefined) {
      await tx.serviceExternalAddon.deleteMany({ where: { serviceId: id } });
      if (externalAddons.length > 0) {
        await tx.serviceExternalAddon.createMany({
          data: externalAddons.map((link) => ({
            tenantId: TENANT_ID,
            space,
            serviceId: id,
            externalAddonId: link.externalAddonId,
            saleMode: link.saleMode,
            quantity: link.quantity ?? 1,
          })),
        });
      }
    }
  });

  const dto = (await getService(id))!;
  await maybeRecordPriceVersion(dto, userId);
  return dto;
}

export async function softDeleteService(id: string): Promise<void> {
  const existing = await getService(id);
  if (!existing) throw new NotFoundError("Serviço não encontrado");
  await prisma.service.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ------------------------------ Combos ------------------------------

export interface ComboSimulationInput {
  items: { serviceId: string; quantity: number }[];
  discountType?: PricingDiscountType;
  discountValue?: number;
  externalAddons?: ExternalAddonLinkInput[];
}

export interface ComboSimulationResult {
  pricing: ReturnType<typeof computeComboPricing>;
  consolidatable: ReturnType<typeof detectConsolidatableComponents>;
  missingServiceIds: string[];
}

/**
 * Resolve os serviços selecionados (preço + natureza) e os componentes deles
 * (para detectar consolidação), e roda o motor de precificação de combo
 * (§11). Usado tanto pelo preview no ComboForm quanto pela persistência
 * (createCombo/updateCombo com autoPricing). Não persiste nada.
 */
export async function simulateCombo(
  input: ComboSimulationInput,
): Promise<ComboSimulationResult> {
  const space = await getActiveSpaceId();
  const serviceIds = input.items.map((i) => i.serviceId);
  const services =
    serviceIds.length > 0
      ? await prisma.service.findMany({
          where: {
            id: { in: serviceIds },
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
          },
          select: {
            id: true,
            minPrice: true,
            idealPrice: true,
            premiumPrice: true,
            nature: true,
          },
        })
      : [];
  const serviceMap = new Map(services.map((s) => [s.id, s]));

  const pricingItems: ComboPricingItem[] = input.items.flatMap((i) => {
    const s = serviceMap.get(i.serviceId);
    if (!s) return [];
    return [
      {
        serviceId: s.id,
        minPrice: dec(s.minPrice) ?? 0,
        idealPrice: dec(s.idealPrice) ?? 0,
        premiumPrice: dec(s.premiumPrice) ?? 0,
        nature: s.nature,
        quantity: i.quantity,
      },
    ];
  });

  const discount =
    input.discountType && input.discountType !== "NONE" && input.discountValue
      ? { type: input.discountType, value: input.discountValue }
      : undefined;
  const addonLinks = await resolveActiveExternalAddonLinks(
    input.externalAddons,
    space,
  );
  const includedLinks = addonLinks.filter(
    (link) => link.saleMode === "INCLUDED",
  );
  const addons = includedLinks.length
    ? await prisma.externalAddon.findMany({
        where: {
          id: { in: includedLinks.map((link) => link.externalAddonId) },
          tenantId: TENANT_ID,
          space,
          active: true,
        },
      })
    : [];
  const addonById = new Map(addons.map((addon) => [addon.id, addon]));
  const externalPricing = includedLinks.flatMap((link) => {
    const addon = addonById.get(link.externalAddonId);
    if (!addon) return [];
    const calculated = calculateExternalAddonPricing({
      costAmount: Number(addon.costAmount),
      exchangeRateToBRL: Number(addon.exchangeRateToBRL),
      targetMarginPercent: Number(addon.targetMarginPercent),
      manualSalePrice:
        addon.manualSalePrice == null ? null : Number(addon.manualSalePrice),
      costBillingMode: addon.costBillingMode,
      capacityUnits: addon.capacityUnits,
    });
    return [
      {
        // computeComboPricing multiplica por quantidade, então aqui vai o
        // custo UNITÁRIO: numa assinatura com capacidade, 2 canais custam
        // 2 × (plano / teto), não 2 × o plano inteiro.
        costBRL: calculated.unitCostBRL,
        salePrice: calculated.salePrice,
        saleBillingPeriod: addon.saleBillingPeriod,
        quantity: link.quantity ?? 1,
      },
    ];
  });
  const pricing = computeComboPricing(pricingItems, discount, externalPricing);

  const components =
    serviceIds.length > 0
      ? await prisma.serviceComponent.findMany({
          where: { serviceId: { in: serviceIds } },
          select: { serviceId: true, name: true, consolidatable: true },
        })
      : [];
  const consolidatable = detectConsolidatableComponents(components);

  return {
    pricing,
    consolidatable,
    missingServiceIds: serviceIds.filter((id) => !serviceMap.has(id)),
  };
}

/**
 * Quando autoPricing está ativo (default), recalcula min/ideal/premium/setup
 * a partir dos itens do combo (server-side, autoritativo — não confia no
 * valor calculado no cliente). `idealPrice` é o preço FINAL já com desconto
 * aplicado (o que o cliente paga); min/premium continuam sem desconto (faixa
 * de referência). `null` quando autoPricing=false ou sem itens — mantém os
 * valores manuais do payload (retrocompat, combos antigos).
 */
async function computeAutoPrice(
  items: { serviceId: string; quantity: number }[],
  externalAddons: ExternalAddonLinkInput[],
  autoPricing: boolean,
  discountType?: PricingDiscountType,
  discountValue?: number,
): Promise<{
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
  setupPrice: number;
} | null> {
  if (!autoPricing || (items.length === 0 && externalAddons.length === 0)) {
    return null;
  }
  const { pricing } = await simulateCombo({
    items,
    externalAddons,
    discountType,
    discountValue,
  });
  return {
    minPrice: pricing.minPrice,
    idealPrice: pricing.finalPrice,
    premiumPrice: pricing.premiumPrice,
    setupPrice: pricing.setupPrice,
  };
}

function toComboData(input: ComboCreateInput | ComboUpdateInput) {
  // Relações são tratadas à parte (tabelas de junção).
  const {
    serviceIds: _ids,
    items: _items,
    externalAddons: _externalAddons,
    ...rest
  } = input;
  void _ids;
  void _items;
  void _externalAddons;
  return rest;
}

export async function listCombos(
  filters: ComboListFilters = {},
): Promise<ComboDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ComboWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { audience: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.combo.findMany({
    where,
    orderBy: { name: "asc" },
    include: comboInclude,
  });
  return rows.map(toComboDTO);
}

export async function getCombo(id: string): Promise<ComboDTO | null> {
  const space = await getActiveSpaceId();
  const c = await prisma.combo.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: comboInclude,
  });
  return c ? toComboDTO(c) : null;
}

/** Filtra os serviceIds para os que existem no mesmo espaço (segurança). */
async function validServiceIds(
  ids: string[] | undefined,
  space: string,
): Promise<string[]> {
  if (!ids || ids.length === 0) return [];
  const found = await prisma.service.findMany({
    where: { id: { in: ids }, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  return found.map((s) => s.id);
}

export async function createCombo(
  input: ComboCreateInput,
  userId?: string,
): Promise<ComboDTO> {
  const space = await getActiveSpaceId();
  const externalAddons = await resolveActiveExternalAddonLinks(
    input.externalAddons,
    space,
  );
  const items = await resolveComboItems(input, space);
  const autoPrice = await computeAutoPrice(
    items.map((i) => ({ serviceId: i.serviceId, quantity: i.quantity })),
    externalAddons,
    input.autoPricing ?? true,
    input.discountType,
    input.discountValue,
  );
  const c = await prisma.combo.create({
    data: {
      ...(toComboData(input) as Prisma.ComboUncheckedCreateInput),
      ...(autoPrice ?? {}),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
      services: {
        create: items.map((i) => ({
          serviceId: i.serviceId,
          quantity: i.quantity,
          limits: i.limits,
        })),
      },
      ...(externalAddons.length > 0
        ? {
            externalAddons: {
              create: externalAddons.map((link) => ({
                tenantId: TENANT_ID,
                space,
                externalAddonId: link.externalAddonId,
                saleMode: link.saleMode,
                quantity: link.quantity ?? 1,
              })),
            },
          }
        : {}),
    },
    include: comboInclude,
  });
  return toComboDTO(c);
}

export async function updateCombo(
  id: string,
  input: ComboUpdateInput,
): Promise<ComboDTO> {
  const space = await getActiveSpaceId();
  const existing = await getCombo(id);
  if (!existing) throw new NotFoundError("Combo não encontrado");
  const externalAddons =
    input.externalAddons === undefined
      ? undefined
      : await resolveActiveExternalAddonLinks(
          input.externalAddons,
          space,
          existing.externalAddons.map((link) => link.externalAddonId),
        );

  // Quando serviceIds ou items vêm definidos, substitui o conjunto de serviços.
  const replaceServices =
    input.serviceIds !== undefined || input.items !== undefined;
  const items = replaceServices ? await resolveComboItems(input, space) : [];
  const effectiveItems = replaceServices
    ? items.map((i) => ({ serviceId: i.serviceId, quantity: i.quantity }))
    : existing.services.map((s) => ({
        serviceId: s.id,
        quantity: s.quantity,
      }));
  const effectiveExternalAddons =
    externalAddons ??
    existing.externalAddons.map((link) => ({
      externalAddonId: link.externalAddonId,
      saleMode: link.saleMode,
      quantity: link.quantity,
    }));
  const autoPrice = await computeAutoPrice(
    effectiveItems,
    effectiveExternalAddons,
    input.autoPricing ?? existing.autoPricing,
    input.discountType ?? existing.discountType,
    input.discountValue ?? existing.discountValue ?? undefined,
  );

  await prisma.$transaction(async (tx) => {
    await tx.combo.update({
      where: { id },
      data: {
        ...(toComboData(input) as Prisma.ComboUncheckedUpdateInput),
        ...(autoPrice ?? {}),
      },
    });
    if (replaceServices) {
      await tx.comboService.deleteMany({ where: { comboId: id } });
      if (items.length > 0) {
        await tx.comboService.createMany({
          data: items.map((i) => ({
            comboId: id,
            serviceId: i.serviceId,
            quantity: i.quantity,
            limits: i.limits,
          })),
        });
      }
    }
    if (externalAddons !== undefined) {
      await tx.comboExternalAddon.deleteMany({ where: { comboId: id } });
      if (externalAddons.length > 0) {
        await tx.comboExternalAddon.createMany({
          data: externalAddons.map((link) => ({
            tenantId: TENANT_ID,
            space,
            comboId: id,
            externalAddonId: link.externalAddonId,
            saleMode: link.saleMode,
            quantity: link.quantity ?? 1,
          })),
        });
      }
    }
  });

  const c = await getCombo(id);
  return c!;
}

export async function softDeleteCombo(id: string): Promise<void> {
  const existing = await getCombo(id);
  if (!existing) throw new NotFoundError("Combo não encontrado");
  await prisma.combo.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ------------------------------ Stats ------------------------------

export async function getComercialStats(): Promise<ComercialStats> {
  const space = await getActiveSpaceId();
  const base = { tenantId: TENANT_ID, space, deletedAt: null };
  const [services, combos, activeCombos] = await Promise.all([
    prisma.service.count({ where: base }),
    prisma.combo.count({ where: base }),
    prisma.combo.count({ where: { ...base, status: "ACTIVE" } }),
  ]);
  return { services, combos, activeCombos };
}
