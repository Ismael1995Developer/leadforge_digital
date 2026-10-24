/**
 * Funções PURAS de "Combos Site": resolução de preço e conversão pra DTO.
 * Deliberadamente sem import de `prisma`/`@backend/lib/api`/`@backend/lib/spaces/server` —
 * só tipos do Prisma Client — pra dar pra testar com `vitest` sem precisar
 * de banco nem sessão (ver repository.test.ts). O repository.ts (que faz as
 * queries de verdade) importa tudo daqui.
 */

import { Prisma } from "@prisma/client";
import type { SitePackage, Combo } from "@prisma/client";
import type {
  SitePackageDTO,
  PublicSitePackageDTO,
  SitePackageCompositionItem,
} from "./types";

export type SitePackageWithCombo = SitePackage & {
  combo: Pick<
    Combo,
    "id" | "name" | "idealPrice" | "status" | "deletedAt"
  > | null;
};

export const withCombo = {
  combo: {
    select: {
      id: true,
      name: true,
      idealPrice: true,
      status: true,
      deletedAt: true,
    },
  },
} satisfies Prisma.SitePackageInclude;

export function dec(d: Prisma.Decimal | null | undefined): number | null {
  return d === null || d === undefined ? null : Number(d);
}

export function toStringArray(v: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

export function toComposition(
  v: Prisma.JsonValue | null,
): SitePackageCompositionItem[] {
  if (!Array.isArray(v)) return [];
  const out: SitePackageCompositionItem[] = [];
  for (const x of v) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const record = x as Record<string, Prisma.JsonValue>;
    if (!("label" in record) || !("value" in record)) continue;
    const value = Number(record.value);
    if (!Number.isFinite(value)) continue;
    out.push({ label: String(record.label), value });
  }
  return out;
}

/**
 * Preço público resolvido: Combo.idealPrice quando `useComboPrice=true` e o
 * Combo ainda existe/está ativo; senão `priceOverride`. Combo arquivado ou
 * apagado NUNCA vaza preço — cai pro override (ou null, "sob consulta").
 */
export function resolveSitePackagePrice(
  row: SitePackageWithCombo,
): number | null {
  if (row.useComboPrice && row.combo && !row.combo.deletedAt) {
    return dec(row.combo.idealPrice);
  }
  return dec(row.priceOverride);
}

export function toSitePackageDTO(row: SitePackageWithCombo): SitePackageDTO {
  return {
    id: row.id,
    category: row.category,
    placements: row.placements,
    name: row.name,
    slug: row.slug,
    shortDescription: row.shortDescription,
    commercialDescription: row.commercialDescription,
    comboId: row.comboId,
    comboName: row.combo?.name ?? null,
    useComboPrice: row.useComboPrice,
    priceOverride: dec(row.priceOverride),
    resolvedPrice: resolveSitePackagePrice(row),
    pricePeriod: row.pricePeriod,
    pricePerUser: dec(row.pricePerUser),
    minUsers: row.minUsers,
    priceNote: row.priceNote,
    badge: row.badge,
    highlighted: row.highlighted,
    ctaLabel: row.ctaLabel,
    ctaType: row.ctaType,
    destinationUrl: row.destinationUrl,
    trialDays: row.trialDays,
    benefits: toStringArray(row.benefits),
    tools: toStringArray(row.tools),
    composition: toComposition(row.composition),
    additionalText: row.additionalText,
    promoStartsAt: row.promoStartsAt ? row.promoStartsAt.toISOString() : null,
    promoEndsAt: row.promoEndsAt ? row.promoEndsAt.toISOString() : null,
    active: row.active,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** DTO público — nunca inclui comboId, tenantId ou qualquer campo administrativo. */
export function toPublicSitePackageDTO(
  row: SitePackageWithCombo,
): PublicSitePackageDTO {
  return {
    id: row.id,
    category: row.category,
    placements: row.placements,
    name: row.name,
    slug: row.slug,
    shortDescription: row.shortDescription,
    commercialDescription: row.commercialDescription,
    price: resolveSitePackagePrice(row),
    pricePeriod: row.pricePeriod,
    pricePerUser: dec(row.pricePerUser),
    minUsers: row.minUsers,
    priceNote: row.priceNote,
    badge: row.badge,
    highlighted: row.highlighted,
    ctaLabel: row.ctaLabel,
    ctaType: row.ctaType,
    destinationUrl: row.destinationUrl,
    trialDays: row.trialDays,
    benefits: toStringArray(row.benefits),
    tools: toStringArray(row.tools),
    composition: toComposition(row.composition),
    additionalText: row.additionalText,
  };
}

export function toPrismaJson(
  input: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (input === undefined) return Prisma.JsonNull;
  return input as Prisma.InputJsonValue;
}
