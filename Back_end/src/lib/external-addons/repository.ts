import type { ExternalAddon, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  calculateExternalAddonPricing,
  externalAddonAllocatedCost,
} from "./pricing";
import { isBoltenFeatureKey } from "./bolten-catalog";
import { createExternalAddonSchema } from "./validation";
import { logInfo } from "@backend/lib/observability/logger";
import { initialCostVersionData } from "./cost-versions";
import {
  lockCostVersions,
  syncCostVersionTx,
} from "./cost-versions-repository";
import type {
  ExternalAddonCreateInput,
  ExternalAddonUpdateInput,
} from "./validation";
import type {
  ExternalAddonDTO,
  ExternalAddonLinkDTO,
  ExternalAddonLinkInput,
  ExternalAddonOptionDTO,
} from "./types";

const TENANT_ID = "leadforge";

function decimal(value: { toString(): string } | number): number {
  return Number(value);
}

export function financials(addon: ExternalAddon) {
  return calculateExternalAddonPricing({
    costAmount: decimal(addon.costAmount),
    exchangeRateToBRL: decimal(addon.exchangeRateToBRL),
    targetMarginPercent: decimal(addon.targetMarginPercent),
    manualSalePrice:
      addon.manualSalePrice == null ? null : decimal(addon.manualSalePrice),
    costBillingMode: addon.costBillingMode,
    capacityUnits: addon.capacityUnits,
  });
}

function toDTO(
  addon: ExternalAddon & {
    _count?: { serviceLinks: number; comboLinks: number };
  },
  activeClientCount = 0,
): ExternalAddonDTO {
  const pricing = financials(addon);
  return {
    id: addon.id,
    tenantId: addon.tenantId,
    space: addon.space,
    internalName: addon.internalName,
    commercialName: addon.commercialName,
    slug: addon.slug,
    description: addon.description,
    provider: addon.provider,
    featureKey: addon.featureKey,
    active: addon.active,
    costAmount: decimal(addon.costAmount),
    costCurrency: addon.costCurrency,
    exchangeRateToBRL: decimal(addon.exchangeRateToBRL),
    costBillingMode: addon.costBillingMode,
    targetMarginPercent: decimal(addon.targetMarginPercent),
    suggestedPrice: decimal(addon.suggestedPrice),
    manualSalePrice:
      addon.manualSalePrice == null ? null : decimal(addon.manualSalePrice),
    salePrice: pricing.salePrice,
    saleBillingPeriod: addon.saleBillingPeriod,
    costBRL: pricing.costBRL,
    unitCostBRL: pricing.unitCostBRL,
    grossProfit: pricing.grossProfit,
    effectiveMarginPercent: pricing.effectiveMarginPercent,
    serviceCount: addon._count?.serviceLinks ?? 0,
    comboCount: addon._count?.comboLinks ?? 0,
    activeClientCount,
    planName: addon.planName,
    capacityUnits: addon.capacityUnits,
    capacityUnit: addon.capacityUnit,
    createdAt: addon.createdAt.toISOString(),
    updatedAt: addon.updatedAt.toISOString(),
  };
}

export async function listExternalAddons(): Promise<ExternalAddonDTO[]> {
  const space = await getActiveSpaceId();
  const [addons, activeClients] = await Promise.all([
    prisma.externalAddon.findMany({
      where: { tenantId: TENANT_ID, space },
      orderBy: [{ active: "desc" }, { commercialName: "asc" }],
      include: {
        _count: { select: { serviceLinks: true, comboLinks: true } },
      },
    }),
    prisma.clientFeatureEntitlement.groupBy({
      by: ["externalAddonId", "clientId"],
      where: { tenantId: TENANT_ID, space, active: true },
    }),
  ]);
  const counts = new Map<string, number>();
  for (const row of activeClients) {
    counts.set(row.externalAddonId, (counts.get(row.externalAddonId) ?? 0) + 1);
  }
  return addons.map((addon) => toDTO(addon, counts.get(addon.id) ?? 0));
}

export async function listExternalAddonOptions(
  includeInactive = false,
): Promise<ExternalAddonOptionDTO[]> {
  const space = await getActiveSpaceId();
  const addons = await prisma.externalAddon.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      ...(includeInactive ? {} : { active: true }),
    },
    orderBy: { commercialName: "asc" },
  });
  return addons.map((addon) => ({
    id: addon.id,
    commercialName: addon.commercialName,
    featureKey: addon.featureKey,
    active: addon.active,
    salePrice: financials(addon).salePrice,
    saleBillingPeriod: addon.saleBillingPeriod,
  }));
}

export async function getExternalAddon(
  id: string,
): Promise<ExternalAddonDTO | null> {
  const space = await getActiveSpaceId();
  const addon = await prisma.externalAddon.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    include: {
      _count: { select: { serviceLinks: true, comboLinks: true } },
    },
  });
  if (!addon) return null;
  const activeClients = await prisma.clientFeatureEntitlement.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      externalAddonId: id,
      active: true,
    },
    distinct: ["clientId"],
    select: { clientId: true },
  });
  return toDTO(addon, activeClients.length);
}

function createData(input: ExternalAddonCreateInput, space: string) {
  const pricing = calculateExternalAddonPricing(input);
  return {
    ...input,
    description: input.description ?? null,
    manualSalePrice: input.manualSalePrice ?? null,
    planName: input.planName ?? null,
    capacityUnits: input.capacityUnits ?? null,
    capacityUnit: input.capacityUnit ?? null,
    suggestedPrice: pricing.suggestedPrice,
    tenantId: TENANT_ID,
    space,
  } satisfies Prisma.ExternalAddonUncheckedCreateInput;
}

/** Campos de custo do recurso, no formato da vigência (Feature-068.2). */
function costFieldsOfData(data: ReturnType<typeof createData>) {
  return {
    costAmount: data.costAmount,
    costCurrency: data.costCurrency,
    exchangeRateToBRL: data.exchangeRateToBRL,
    costBillingMode: data.costBillingMode,
    capacityUnits: data.capacityUnits,
  };
}

export async function createExternalAddon(
  input: ExternalAddonCreateInput,
  actorId: string | null = null,
): Promise<ExternalAddonDTO> {
  const space = await getActiveSpaceId();
  const data = createData(input, space);
  // Recurso e primeira vigência de custo nascem no mesmo comando (068.2).
  const addon = await prisma.externalAddon.create({
    data: {
      ...data,
      costVersions: {
        create: initialCostVersionData(costFieldsOfData(data), actorId),
      },
    },
  });
  return toDTO(addon);
}

export async function updateExternalAddon(
  id: string,
  patch: ExternalAddonUpdateInput,
  actorId: string | null = null,
): Promise<ExternalAddonDTO> {
  const space = await getActiveSpaceId();
  const current = await prisma.externalAddon.findFirst({
    where: { id, tenantId: TENANT_ID, space },
  });
  if (!current) throw new NotFoundError("Recurso externo nao encontrado.");
  // Entitlements copiam a featureKey: trocar a chave de uma ferramenta Bolten
  // faria os contratos já assinados apontarem para outra ferramenta.
  if (
    isBoltenFeatureKey(current.featureKey) &&
    patch.featureKey !== undefined &&
    patch.featureKey !== current.featureKey
  ) {
    throw new BadRequestError(
      "A capability de um recurso Bolten do catalogo nao pode ser alterada.",
    );
  }

  const merged = createExternalAddonSchema.safeParse({
    internalName: patch.internalName ?? current.internalName,
    commercialName: patch.commercialName ?? current.commercialName,
    slug: patch.slug ?? current.slug,
    description:
      patch.description === undefined ? current.description : patch.description,
    provider: patch.provider ?? current.provider,
    featureKey: patch.featureKey ?? current.featureKey,
    active: patch.active ?? current.active,
    costAmount: patch.costAmount ?? decimal(current.costAmount),
    costCurrency: patch.costCurrency ?? current.costCurrency,
    exchangeRateToBRL:
      patch.exchangeRateToBRL ?? decimal(current.exchangeRateToBRL),
    costBillingMode: patch.costBillingMode ?? current.costBillingMode,
    targetMarginPercent:
      patch.targetMarginPercent ?? decimal(current.targetMarginPercent),
    // undefined preserva o preco manual; null o remove explicitamente.
    manualSalePrice:
      patch.manualSalePrice === undefined
        ? current.manualSalePrice == null
          ? null
          : decimal(current.manualSalePrice)
        : patch.manualSalePrice,
    saleBillingPeriod: patch.saleBillingPeriod ?? current.saleBillingPeriod,
    // undefined preserva o valor atual; null limpa explicitamente.
    planName: patch.planName === undefined ? current.planName : patch.planName,
    capacityUnits:
      patch.capacityUnits === undefined
        ? current.capacityUnits
        : patch.capacityUnits,
    capacityUnit:
      patch.capacityUnit === undefined
        ? current.capacityUnit
        : patch.capacityUnit,
  });
  if (!merged.success) {
    throw new BadRequestError(
      merged.error.issues[0]?.message ?? "Dados invalidos.",
    );
  }
  const data = createData(merged.data, space);
  // Custo alterado fecha a vigência aberta e abre outra (068.2), na mesma
  // transação e sob o lock do recurso: edições concorrentes se enfileiram.
  const { addon, costVersion } = await prisma.$transaction(async (tx) => {
    await lockCostVersions(tx, id);
    const updated = await tx.externalAddon.update({ where: { id }, data });
    return {
      addon: updated,
      costVersion: await syncCostVersionTx(tx, updated, actorId),
    };
  });
  if (costVersion.kind === "opened") {
    // Sem valor monetário no log: o histórico é a própria vigência.
    await logInfo({
      scope: "external-addons",
      action: "external-addon-cost-version-opened",
      message: "O custo de um recurso externo ganhou uma nova vigência.",
      tenantId: TENANT_ID,
      space,
      userId: actorId ?? undefined,
      metadata: {
        externalAddonId: id,
        versionId: costVersion.versionId,
        closedVersionId: costVersion.closedVersionId,
        effectiveFrom: costVersion.effectiveFrom.toISOString(),
      },
    });
  }
  return toDTO(addon);
}

export async function resolveActiveExternalAddonLinks(
  links: readonly ExternalAddonLinkInput[] | undefined,
  space: string,
  allowedInactiveIds: readonly string[] = [],
): Promise<ExternalAddonLinkInput[]> {
  if (!links?.length) return [];
  const ids = [...new Set(links.map((link) => link.externalAddonId))];
  if (ids.length !== links.length) {
    throw new BadRequestError("Nao repita o mesmo recurso externo.");
  }
  const existing = await prisma.externalAddon.findMany({
    where: {
      id: { in: ids },
      tenantId: TENANT_ID,
      space,
      OR: [{ active: true }, { id: { in: [...allowedInactiveIds] } }],
    },
    select: { id: true },
  });
  if (existing.length !== ids.length) {
    throw new BadRequestError(
      "Um recurso externo nao existe neste espaco ou esta inativo.",
    );
  }
  return links.map((link) => ({
    externalAddonId: link.externalAddonId,
    saleMode: link.saleMode,
    quantity: link.quantity ?? 1,
  }));
}

export function toExternalAddonLinkDTO(link: {
  externalAddonId: string;
  saleMode: "INCLUDED" | "OPTIONAL";
  quantity: { toString(): string } | number;
  externalAddon: {
    commercialName: string;
    featureKey: string;
    active: boolean;
  };
}): ExternalAddonLinkDTO {
  return {
    externalAddonId: link.externalAddonId,
    saleMode: link.saleMode,
    quantity: decimal(link.quantity),
    commercialName: link.externalAddon.commercialName,
    featureKey: link.externalAddon.featureKey,
    active: link.externalAddon.active,
  };
}

/** Soma somente recursos INCLUDED; opcionais continuam com preço separado. */
export async function calculateIncludedExternalAddonCost(
  links: readonly ExternalAddonLinkInput[],
  space: string,
): Promise<number> {
  const included = links.filter((link) => link.saleMode === "INCLUDED");
  if (included.length === 0) return 0;
  const addons = await prisma.externalAddon.findMany({
    where: {
      id: { in: included.map((link) => link.externalAddonId) },
      tenantId: TENANT_ID,
      space,
      active: true,
    },
  });
  const byId = new Map(addons.map((addon) => [addon.id, addon]));
  return included.reduce((total, link) => {
    const addon = byId.get(link.externalAddonId);
    if (!addon) return total;
    // Rateio por unidade de capacidade quando for assinatura compartilhada:
    // dois canais do Postiz custam 2 × (plano / 30), não 2 × o plano inteiro.
    return (
      total +
      externalAddonAllocatedCost(
        financials(addon).costBRL,
        {
          costBillingMode: addon.costBillingMode,
          capacityUnits: addon.capacityUnits,
        },
        link.quantity ?? 1,
      )
    );
  }, 0);
}

export async function calculateServiceIncludedExternalAddonCost(
  serviceId: string,
  space: string,
): Promise<number> {
  const links = await prisma.serviceExternalAddon.findMany({
    where: {
      serviceId,
      tenantId: TENANT_ID,
      space,
      saleMode: "INCLUDED",
      externalAddon: { active: true },
    },
    select: { externalAddonId: true, saleMode: true, quantity: true },
  });
  return calculateIncludedExternalAddonCost(
    links.map((link) => ({
      externalAddonId: link.externalAddonId,
      saleMode: link.saleMode,
      quantity: decimal(link.quantity),
    })),
    space,
  );
}
