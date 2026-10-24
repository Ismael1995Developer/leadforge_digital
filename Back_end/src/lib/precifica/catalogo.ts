/**
 * LeadForge Precifica — Catálogo: perfis de SLA. Categorias de serviço e
 * complexidade são constantes fixas (categorias-servico.ts, complexidade.ts).
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import type {
  SlaProfile,
  SlaKind,
  ComponentTemplate,
  Prisma,
} from "@prisma/client";
import { NotFoundError } from "@backend/lib/api-errors";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SlaProfileDTO, ComponentTemplateDTO } from "./catalogo-types";

// Reexporta os tipos/labels client-safe para quem já importa daqui (server).
export * from "./catalogo-types";

// Painel apenas: todas as rotas deste módulo são `requireTenantAdmin()`,
// então sempre há sessão para resolver e conferir o tenant.
import { resolvePricingTenantId } from "./tenant";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

function decOrNull(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

// ----------------------------- Validação -----------------------------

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

export type SlaProfileInput = z.infer<typeof slaProfileSchema>;

// ----------------------------- Seeds -----------------------------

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

async function ensureSlaSeed(space: string, tenantId: string): Promise<void> {
  const count = await prisma.slaProfile.count({
    where: { tenantId, space, deletedAt: null },
  });
  if (count > 0) return;
  await prisma.slaProfile.createMany({
    data: DEFAULT_SLA.map((s, i) => ({
      tenantId,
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
  const tenantId = await resolvePricingTenantId();
  await ensureSlaSeed(space, tenantId);
  const rows = await prisma.slaProfile.findMany({
    where: { tenantId, space, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toSlaDTO);
}

export async function createSlaProfile(
  input: SlaProfileInput,
): Promise<SlaProfileDTO> {
  const space = await getActiveSpaceId();
  const tenantId = await resolvePricingTenantId();
  const max = await prisma.slaProfile.aggregate({
    where: { tenantId, space },
    _max: { position: true },
  });
  const created = await prisma.slaProfile.create({
    data: {
      tenantId,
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
  const tenantId = await resolvePricingTenantId();
  const s = await prisma.slaProfile.findFirst({
    where: { id, tenantId, space, deletedAt: null },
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
  const tenantId = await resolvePricingTenantId();
  const s = await prisma.slaProfile.findFirst({
    where: { id, tenantId, space, deletedAt: null },
  });
  if (!s) throw new NotFoundError("Perfil de SLA não encontrado");
  await prisma.slaProfile.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ----------------------------- Modelos de componente (§6) -----------------------------

const optDecimal = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const optInt = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}, z.number().int().positive("Valor inválido").optional());

const optId = z.preprocess(
  (v) => (v === "" || v == null ? undefined : v),
  z.string().max(50).optional(),
);

export const componentTemplateSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(180),
  kind: z.enum(["HOURS", "UNIT", "RECURRING", "YEARLY"]),
  hours: optDecimal,
  unitPrice: optDecimal,
  defaultQuantity: optInt,
  technicalAreaId: optId,
  consolidatable: z.boolean().optional(),
  active: z.boolean().optional(),
});

export type ComponentTemplateInput = z.infer<typeof componentTemplateSchema>;

function toComponentTemplateDTO(c: ComponentTemplate): ComponentTemplateDTO {
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    hours: decOrNull(c.hours),
    unitPrice: decOrNull(c.unitPrice),
    defaultQuantity: c.defaultQuantity,
    technicalAreaId: c.technicalAreaId,
    consolidatable: c.consolidatable,
    position: c.position,
    active: c.active,
  };
}

export async function listComponentTemplates(): Promise<
  ComponentTemplateDTO[]
> {
  const space = await getActiveSpaceId();
  const tenantId = await resolvePricingTenantId();
  const rows = await prisma.componentTemplate.findMany({
    where: { tenantId, space, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toComponentTemplateDTO);
}

export async function createComponentTemplate(
  input: ComponentTemplateInput,
): Promise<ComponentTemplateDTO> {
  const space = await getActiveSpaceId();
  const tenantId = await resolvePricingTenantId();
  const max = await prisma.componentTemplate.aggregate({
    where: { tenantId, space },
    _max: { position: true },
  });
  const created = await prisma.componentTemplate.create({
    data: {
      tenantId,
      space,
      name: input.name,
      kind: input.kind,
      hours: input.hours ?? null,
      unitPrice: input.unitPrice ?? null,
      defaultQuantity: input.defaultQuantity ?? 1,
      technicalAreaId: input.technicalAreaId ?? null,
      consolidatable: input.consolidatable ?? false,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toComponentTemplateDTO(created);
}

export async function updateComponentTemplate(
  id: string,
  input: Partial<ComponentTemplateInput>,
): Promise<ComponentTemplateDTO> {
  const space = await getActiveSpaceId();
  const tenantId = await resolvePricingTenantId();
  const c = await prisma.componentTemplate.findFirst({
    where: { id, tenantId, space, deletedAt: null },
  });
  if (!c) throw new NotFoundError("Modelo de componente não encontrado");
  const updated = await prisma.componentTemplate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.hours !== undefined ? { hours: input.hours ?? null } : {}),
      ...(input.unitPrice !== undefined
        ? { unitPrice: input.unitPrice ?? null }
        : {}),
      ...(input.defaultQuantity !== undefined
        ? { defaultQuantity: input.defaultQuantity }
        : {}),
      ...(input.technicalAreaId !== undefined
        ? { technicalAreaId: input.technicalAreaId ?? null }
        : {}),
      ...(input.consolidatable !== undefined
        ? { consolidatable: input.consolidatable }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toComponentTemplateDTO(updated);
}

export async function deleteComponentTemplate(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const tenantId = await resolvePricingTenantId();
  const c = await prisma.componentTemplate.findFirst({
    where: { id, tenantId, space, deletedAt: null },
  });
  if (!c) throw new NotFoundError("Modelo de componente não encontrado");
  await prisma.componentTemplate.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
