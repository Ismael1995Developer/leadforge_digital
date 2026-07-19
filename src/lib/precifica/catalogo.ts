/**
 * LeadForge Precifica — Fase 2 (Catálogo): cadastros de config que alimentam o
 * motor: categorias de serviço, perfis de complexidade e perfis de SLA. Ficam
 * em Configurações (admin). São escopados por espaço (padrão dos catálogos do
 * Comercial). Ver memory leadforge-precifica.
 *
 * Types + validação + repositório num arquivo só (entidades pequenas e coesas).
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type {
  ServiceCategory,
  ComplexityProfile,
  SlaProfile,
  SlaKind,
  Prisma,
} from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type {
  ServiceCategoryDTO,
  ComplexityProfileDTO,
  SlaProfileDTO,
} from "./catalogo-types";

// Reexporta os tipos/labels client-safe para quem já importa daqui (server).
export * from "./catalogo-types";

const TENANT_ID = "leadforge";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

// ----------------------------- Validação -----------------------------

export const serviceCategorySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  active: z.boolean().optional(),
});

const numFrom = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number());

export const complexityProfileSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  multiplier: numFrom.pipe(
    z.number().min(0.1, "Mínimo 0,1").max(10, "Máximo 10"),
  ),
  scoreMax: z.preprocess((v) => {
    if (v === "" || v === null || v === undefined) return undefined;
    const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  }, z.number().min(1).max(3).nullable().optional()),
  active: z.boolean().optional(),
});

const fraction = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().min(0).max(1));

export const slaProfileSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  kind: z.enum(["DELIVERY", "SUPPORT"]),
  additionalPct: fraction,
  requiresApproval: z.boolean().optional(),
  active: z.boolean().optional(),
});

export type ServiceCategoryInput = z.infer<typeof serviceCategorySchema>;
export type ComplexityProfileInput = z.infer<typeof complexityProfileSchema>;
export type SlaProfileInput = z.infer<typeof slaProfileSchema>;

// ----------------------------- Seeds -----------------------------

const DEFAULT_COMPLEXITY: {
  name: string;
  multiplier: number;
  scoreMax: number | null;
}[] = [
  { name: "Simples", multiplier: 1.0, scoreMax: 1.4 },
  { name: "Intermediária", multiplier: 1.2, scoreMax: 2.2 },
  { name: "Avançada", multiplier: 1.5, scoreMax: 3.0 },
  { name: "Personalizada", multiplier: 1.0, scoreMax: null },
];

const DEFAULT_SLA: {
  name: string;
  kind: SlaKind;
  additionalPct: number;
  requiresApproval: boolean;
}[] = [
  {
    name: "Normal",
    kind: "DELIVERY",
    additionalPct: 0,
    requiresApproval: false,
  },
  {
    name: "Prioritário",
    kind: "DELIVERY",
    additionalPct: 0.15,
    requiresApproval: false,
  },
  {
    name: "Urgente",
    kind: "DELIVERY",
    additionalPct: 0.3,
    requiresApproval: false,
  },
  {
    name: "Crítico",
    kind: "DELIVERY",
    additionalPct: 0.5,
    requiresApproval: true,
  },
];

// ----------------------------- Categorias de serviço -----------------------------

function toCategoryDTO(c: ServiceCategory): ServiceCategoryDTO {
  return {
    id: c.id,
    name: c.name,
    position: c.position,
    active: c.active,
  };
}

export async function listServiceCategories(): Promise<ServiceCategoryDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.serviceCategory.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toCategoryDTO);
}

export async function createServiceCategory(
  input: ServiceCategoryInput,
): Promise<ServiceCategoryDTO> {
  const space = await getActiveSpaceId();
  const max = await prisma.serviceCategory.aggregate({
    where: { tenantId: TENANT_ID, space },
    _max: { position: true },
  });
  const created = await prisma.serviceCategory.create({
    data: {
      tenantId: TENANT_ID,
      space,
      name: input.name,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toCategoryDTO(created);
}

export async function updateServiceCategory(
  id: string,
  input: Partial<ServiceCategoryInput>,
): Promise<ServiceCategoryDTO> {
  const space = await getActiveSpaceId();
  const cat = await prisma.serviceCategory.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!cat) throw new NotFoundError("Categoria não encontrada");
  const updated = await prisma.serviceCategory.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toCategoryDTO(updated);
}

export async function deleteServiceCategory(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const cat = await prisma.serviceCategory.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!cat) throw new NotFoundError("Categoria não encontrada");
  await prisma.serviceCategory.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ----------------------------- Perfis de complexidade -----------------------------

function toComplexityDTO(c: ComplexityProfile): ComplexityProfileDTO {
  return {
    id: c.id,
    name: c.name,
    multiplier: dec(c.multiplier),
    scoreMax: c.scoreMax != null ? dec(c.scoreMax) : null,
    position: c.position,
    active: c.active,
  };
}

async function ensureComplexitySeed(space: string): Promise<void> {
  const count = await prisma.complexityProfile.count({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (count > 0) return;
  await prisma.complexityProfile.createMany({
    data: DEFAULT_COMPLEXITY.map((c, i) => ({
      tenantId: TENANT_ID,
      space,
      name: c.name,
      multiplier: c.multiplier,
      scoreMax: c.scoreMax,
      position: i,
    })),
  });
}

export async function listComplexityProfiles(): Promise<
  ComplexityProfileDTO[]
> {
  const space = await getActiveSpaceId();
  await ensureComplexitySeed(space);
  const rows = await prisma.complexityProfile.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toComplexityDTO);
}

export async function createComplexityProfile(
  input: ComplexityProfileInput,
): Promise<ComplexityProfileDTO> {
  const space = await getActiveSpaceId();
  const max = await prisma.complexityProfile.aggregate({
    where: { tenantId: TENANT_ID, space },
    _max: { position: true },
  });
  const created = await prisma.complexityProfile.create({
    data: {
      tenantId: TENANT_ID,
      space,
      name: input.name,
      multiplier: input.multiplier,
      scoreMax: input.scoreMax ?? null,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toComplexityDTO(created);
}

export async function updateComplexityProfile(
  id: string,
  input: Partial<ComplexityProfileInput>,
): Promise<ComplexityProfileDTO> {
  const space = await getActiveSpaceId();
  const c = await prisma.complexityProfile.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!c) throw new NotFoundError("Perfil de complexidade não encontrado");
  const updated = await prisma.complexityProfile.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.multiplier !== undefined
        ? { multiplier: input.multiplier }
        : {}),
      ...(input.scoreMax !== undefined ? { scoreMax: input.scoreMax } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toComplexityDTO(updated);
}

export async function deleteComplexityProfile(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const c = await prisma.complexityProfile.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!c) throw new NotFoundError("Perfil de complexidade não encontrado");
  await prisma.complexityProfile.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ----------------------------- Perfis de SLA -----------------------------

function toSlaDTO(s: SlaProfile): SlaProfileDTO {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    additionalPct: dec(s.additionalPct),
    requiresApproval: s.requiresApproval,
    position: s.position,
    active: s.active,
  };
}

async function ensureSlaSeed(space: string): Promise<void> {
  const count = await prisma.slaProfile.count({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (count > 0) return;
  await prisma.slaProfile.createMany({
    data: DEFAULT_SLA.map((s, i) => ({
      tenantId: TENANT_ID,
      space,
      name: s.name,
      kind: s.kind,
      additionalPct: s.additionalPct,
      requiresApproval: s.requiresApproval,
      position: i,
    })),
  });
}

export async function listSlaProfiles(): Promise<SlaProfileDTO[]> {
  const space = await getActiveSpaceId();
  await ensureSlaSeed(space);
  const rows = await prisma.slaProfile.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toSlaDTO);
}

export async function createSlaProfile(
  input: SlaProfileInput,
): Promise<SlaProfileDTO> {
  const space = await getActiveSpaceId();
  const max = await prisma.slaProfile.aggregate({
    where: { tenantId: TENANT_ID, space },
    _max: { position: true },
  });
  const created = await prisma.slaProfile.create({
    data: {
      tenantId: TENANT_ID,
      space,
      name: input.name,
      kind: input.kind,
      additionalPct: input.additionalPct,
      requiresApproval: input.requiresApproval ?? false,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toSlaDTO(created);
}

export async function updateSlaProfile(
  id: string,
  input: Partial<SlaProfileInput>,
): Promise<SlaProfileDTO> {
  const space = await getActiveSpaceId();
  const s = await prisma.slaProfile.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!s) throw new NotFoundError("Perfil de SLA não encontrado");
  const updated = await prisma.slaProfile.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.additionalPct !== undefined
        ? { additionalPct: input.additionalPct }
        : {}),
      ...(input.requiresApproval !== undefined
        ? { requiresApproval: input.requiresApproval }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toSlaDTO(updated);
}

export async function deleteSlaProfile(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const s = await prisma.slaProfile.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!s) throw new NotFoundError("Perfil de SLA não encontrado");
  await prisma.slaProfile.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
