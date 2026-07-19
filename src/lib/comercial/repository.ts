/**
 * Repositório do módulo Comercial (Serviços & Combos) — PostgreSQL (Prisma).
 * Escopado pelo espaço ativo; soft delete; combos compostos por serviços.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, Service, Combo } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type {
  ServiceDTO,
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

export function toServiceDTO(s: Service): ServiceDTO {
  return {
    ...s,
    minPrice: dec(s.minPrice),
    idealPrice: dec(s.idealPrice),
    premiumPrice: dec(s.premiumPrice),
    defaultHours: dec(s.defaultHours),
    directCosts: dec(s.directCosts),
    checklist: Array.isArray(s.checklist)
      ? (s.checklist as unknown as ChecklistItem[])
      : [],
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    deletedAt: s.deletedAt ? s.deletedAt.toISOString() : null,
  };
}

type ComboWithServices = Combo & {
  services: { service: { id: string; name: string } }[];
};

export function toComboDTO(c: ComboWithServices): ComboDTO {
  return {
    ...c,
    minPrice: dec(c.minPrice),
    idealPrice: dec(c.idealPrice),
    premiumPrice: dec(c.premiumPrice),
    setupPrice: dec(c.setupPrice),
    services: c.services.map((cs) => ({
      id: cs.service.id,
      name: cs.service.name,
    })),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  };
}

const comboInclude = {
  services: { include: { service: { select: { id: true, name: true } } } },
} satisfies Prisma.ComboInclude;

// ------------------------------ Serviços ------------------------------

function toServiceData(input: ServiceCreateInput | ServiceUpdateInput) {
  const { checklist, ...rest } = input;
  return {
    ...rest,
    ...(checklist !== undefined
      ? { checklist: checklist as unknown as Prisma.InputJsonValue }
      : {}),
  };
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
  });
  return s ? toServiceDTO(s) : null;
}

export async function createService(
  input: ServiceCreateInput,
  userId?: string,
): Promise<ServiceDTO> {
  const space = await getActiveSpaceId();
  const s = await prisma.service.create({
    data: {
      ...(toServiceData(input) as Prisma.ServiceUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
  });
  return toServiceDTO(s);
}

export async function updateService(
  id: string,
  input: ServiceUpdateInput,
): Promise<ServiceDTO> {
  const existing = await getService(id);
  if (!existing) throw new NotFoundError("Serviço não encontrado");
  const s = await prisma.service.update({
    where: { id },
    data: toServiceData(input) as Prisma.ServiceUncheckedUpdateInput,
  });
  return toServiceDTO(s);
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

function toComboData(input: ComboCreateInput | ComboUpdateInput) {
  // serviceIds é tratado à parte (tabela de junção).
  const { serviceIds: _ignore, ...rest } = input;
  void _ignore;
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
  const serviceIds = await validServiceIds(input.serviceIds, space);
  const c = await prisma.combo.create({
    data: {
      ...(toComboData(input) as Prisma.ComboUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
      services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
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

  // Quando serviceIds vem definido, substitui o conjunto de serviços.
  const replaceServices = input.serviceIds !== undefined;
  const serviceIds = replaceServices
    ? await validServiceIds(input.serviceIds, space)
    : [];

  await prisma.$transaction(async (tx) => {
    await tx.combo.update({
      where: { id },
      data: toComboData(input) as Prisma.ComboUncheckedUpdateInput,
    });
    if (replaceServices) {
      await tx.comboService.deleteMany({ where: { comboId: id } });
      if (serviceIds.length > 0) {
        await tx.comboService.createMany({
          data: serviceIds.map((serviceId) => ({ comboId: id, serviceId })),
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
