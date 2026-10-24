/**
 * Repositório de "Combos Site" — pacotes públicos administráveis. O Combo
 * comercial continua sendo a entidade de produto (preço, serviços); este
 * módulo só decide COMO/SE ele é publicado no site (ver comentário no model
 * SitePackage em schema.prisma).
 *
 * Resolução de preço: nunca lida diretamente aqui pelo frontend — toda rota
 * (painel, pública, checkout) passa por `resolveSitePackagePrice`, que relê o
 * Combo do banco a cada chamada. Isso é o que impede um preço manipulado via
 * DevTools/API de chegar a um pagamento real (item 28 do briefing).
 */

import { Prisma } from "@prisma/client";
import type { SitePackageCategory, SitePackagePlacement } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { slugify } from "@backend/lib/crm/slug";
import {
  withCombo,
  toSitePackageDTO,
  toPublicSitePackageDTO,
  toPrismaJson,
  resolveSitePackagePrice,
  type SitePackageWithCombo,
} from "./dto";
import type {
  SitePackageDTO,
  PublicSitePackageDTO,
  SitePackageListFilters,
} from "./types";
import type {
  SitePackageCreateInput,
  SitePackageUpdateInput,
} from "./validation";

export { resolveSitePackagePrice, toPublicSitePackageDTO };

const TENANT_ID = "leadforge";

/** Valida, DEPOIS de mesclar com o registro existente (update parcial), que o
 *  estado final é consistente — a checagem crua do Zod só enxerga o payload
 *  recebido, não o registro já salvo (ver comentário em validation.ts). */
async function assertEffectiveStateValid(
  comboId: string | null | undefined,
  useComboPrice: boolean,
  priceOverride: number | null,
  ctaType: string,
  destinationUrl: string | null | undefined,
): Promise<void> {
  if (useComboPrice && !comboId) {
    throw new BadRequestError("Selecione um Combo para usar o preço dele.");
  }
  if (ctaType === "CUSTOM_URL" && !destinationUrl) {
    throw new BadRequestError(
      "Informe o link de destino para este tipo de CTA.",
    );
  }
  if (ctaType === "MERCADO_PAGO" && !useComboPrice && priceOverride === null) {
    throw new BadRequestError(
      "Checkout via Mercado Pago exige um preço (do Combo ou personalizado).",
    );
  }
  if (comboId) {
    const combo = await prisma.combo.findFirst({
      where: { id: comboId, tenantId: TENANT_ID, deletedAt: null },
      select: { id: true },
    });
    if (!combo) throw new BadRequestError("Combo vinculado não encontrado.");
  }
}

export async function listSitePackages(
  filters: SitePackageListFilters = {},
): Promise<SitePackageDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.SitePackageWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.category) where.category = filters.category;
  if (filters.placement) where.placements = { has: filters.placement };
  if (filters.active !== undefined) where.active = filters.active;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { shortDescription: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.sitePackage.findMany({
    where,
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    include: withCombo,
  });
  return rows.map(toSitePackageDTO);
}

export async function getSitePackage(
  id: string,
): Promise<SitePackageDTO | null> {
  const space = await getActiveSpaceId();
  const row = await prisma.sitePackage.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: withCombo,
  });
  return row ? toSitePackageDTO(row) : null;
}

function promoDates(input: { promoStartsAt?: string; promoEndsAt?: string }): {
  promoStartsAt?: Date | null;
  promoEndsAt?: Date | null;
} {
  const out: { promoStartsAt?: Date | null; promoEndsAt?: Date | null } = {};
  if (input.promoStartsAt !== undefined)
    out.promoStartsAt = input.promoStartsAt
      ? new Date(input.promoStartsAt)
      : null;
  if (input.promoEndsAt !== undefined)
    out.promoEndsAt = input.promoEndsAt ? new Date(input.promoEndsAt) : null;
  return out;
}

export async function createSitePackage(
  input: SitePackageCreateInput,
  userId?: string,
): Promise<SitePackageDTO> {
  const space = await getActiveSpaceId();
  await assertEffectiveStateValid(
    input.comboId ?? null,
    input.useComboPrice ?? false,
    input.priceOverride ?? null,
    input.ctaType ?? "PROPOSAL",
    input.destinationUrl ?? null,
  );

  const slug = slugify(input.name);
  try {
    const row = await prisma.sitePackage.create({
      data: {
        tenantId: TENANT_ID,
        space,
        category: input.category,
        placements: input.placements ?? [],
        name: input.name,
        slug,
        shortDescription: input.shortDescription ?? null,
        commercialDescription: input.commercialDescription ?? null,
        comboId: input.comboId ?? null,
        useComboPrice: input.useComboPrice ?? false,
        priceOverride: input.priceOverride ?? null,
        pricePeriod: input.pricePeriod ?? "MONTHLY",
        pricePerUser: input.pricePerUser ?? null,
        minUsers: input.minUsers ?? null,
        priceNote: input.priceNote ?? null,
        badge: input.badge ?? null,
        highlighted: input.highlighted ?? false,
        ctaLabel: input.ctaLabel,
        ctaType: input.ctaType ?? "PROPOSAL",
        destinationUrl: input.destinationUrl ?? null,
        trialDays: input.trialDays ?? null,
        benefits: toPrismaJson(input.benefits ?? []),
        tools: toPrismaJson(input.tools ?? []),
        composition: toPrismaJson(input.composition ?? []),
        additionalText: input.additionalText ?? null,
        ...promoDates(input),
        active: input.active ?? true,
        sortOrder: input.sortOrder ?? 0,
        createdById: userId ?? null,
      },
      include: withCombo,
    });
    return toSitePackageDTO(row);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe um pacote com esse nome neste espaço.",
      );
    }
    throw err;
  }
}

export async function updateSitePackage(
  id: string,
  input: SitePackageUpdateInput,
): Promise<SitePackageDTO> {
  const existing = await getSitePackage(id);
  if (!existing) throw new NotFoundError("Pacote não encontrado");

  const comboId =
    input.comboId !== undefined ? input.comboId || null : existing.comboId;
  const useComboPrice = input.useComboPrice ?? existing.useComboPrice;
  const priceOverride =
    input.priceOverride !== undefined
      ? input.priceOverride
      : existing.priceOverride;
  const ctaType = input.ctaType ?? existing.ctaType;
  const destinationUrl =
    input.destinationUrl !== undefined
      ? input.destinationUrl
      : existing.destinationUrl;

  await assertEffectiveStateValid(
    comboId,
    useComboPrice,
    useComboPrice ? null : priceOverride,
    ctaType,
    destinationUrl,
  );

  const slug = input.name ? slugify(input.name) : undefined;

  try {
    const row = await prisma.sitePackage.update({
      where: { id },
      data: {
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.placements !== undefined
          ? { placements: input.placements }
          : {}),
        ...(input.name !== undefined ? { name: input.name, slug } : {}),
        ...(input.shortDescription !== undefined
          ? { shortDescription: input.shortDescription ?? null }
          : {}),
        ...(input.commercialDescription !== undefined
          ? { commercialDescription: input.commercialDescription ?? null }
          : {}),
        ...(input.comboId !== undefined
          ? { comboId: input.comboId || null }
          : {}),
        ...(input.useComboPrice !== undefined
          ? { useComboPrice: input.useComboPrice }
          : {}),
        ...(input.priceOverride !== undefined
          ? { priceOverride: input.priceOverride ?? null }
          : {}),
        ...(input.pricePeriod !== undefined
          ? { pricePeriod: input.pricePeriod }
          : {}),
        ...(input.pricePerUser !== undefined
          ? { pricePerUser: input.pricePerUser ?? null }
          : {}),
        ...(input.minUsers !== undefined
          ? { minUsers: input.minUsers ?? null }
          : {}),
        ...(input.priceNote !== undefined
          ? { priceNote: input.priceNote ?? null }
          : {}),
        ...(input.badge !== undefined ? { badge: input.badge ?? null } : {}),
        ...(input.highlighted !== undefined
          ? { highlighted: input.highlighted }
          : {}),
        ...(input.ctaLabel !== undefined ? { ctaLabel: input.ctaLabel } : {}),
        ...(input.ctaType !== undefined ? { ctaType: input.ctaType } : {}),
        ...(input.destinationUrl !== undefined
          ? { destinationUrl: input.destinationUrl ?? null }
          : {}),
        ...(input.trialDays !== undefined
          ? { trialDays: input.trialDays ?? null }
          : {}),
        ...(input.benefits !== undefined
          ? { benefits: toPrismaJson(input.benefits) }
          : {}),
        ...(input.tools !== undefined
          ? { tools: toPrismaJson(input.tools) }
          : {}),
        ...(input.composition !== undefined
          ? { composition: toPrismaJson(input.composition) }
          : {}),
        ...(input.additionalText !== undefined
          ? { additionalText: input.additionalText ?? null }
          : {}),
        ...promoDates(input),
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.sortOrder !== undefined
          ? { sortOrder: input.sortOrder }
          : {}),
      },
      include: withCombo,
    });
    return toSitePackageDTO(row);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe um pacote com esse nome neste espaço.",
      );
    }
    throw err;
  }
}

export async function duplicateSitePackage(
  id: string,
): Promise<SitePackageDTO> {
  const space = await getActiveSpaceId();
  const original = await prisma.sitePackage.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!original) throw new NotFoundError("Pacote não encontrado");

  const baseName = `${original.name} (cópia)`;
  let name = baseName;
  let slug = slugify(name);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const clash = await prisma.sitePackage.findFirst({
      where: { tenantId: TENANT_ID, space, slug },
      select: { id: true },
    });
    if (!clash) break;
    name = `${baseName} ${attempt + 1}`;
    slug = slugify(name);
  }

  const row = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT_ID,
      space,
      category: original.category,
      placements: original.placements,
      name,
      slug,
      shortDescription: original.shortDescription,
      commercialDescription: original.commercialDescription,
      comboId: original.comboId,
      useComboPrice: original.useComboPrice,
      priceOverride: original.priceOverride,
      pricePeriod: original.pricePeriod,
      pricePerUser: original.pricePerUser,
      minUsers: original.minUsers,
      priceNote: original.priceNote,
      badge: original.badge,
      highlighted: false,
      ctaLabel: original.ctaLabel,
      ctaType: original.ctaType,
      destinationUrl: original.destinationUrl,
      trialDays: original.trialDays,
      benefits: original.benefits ?? Prisma.JsonNull,
      tools: original.tools ?? Prisma.JsonNull,
      composition: original.composition ?? Prisma.JsonNull,
      additionalText: original.additionalText,
      active: false,
      sortOrder: original.sortOrder,
    },
    include: withCombo,
  });
  return toSitePackageDTO(row);
}

/** Reordena em lote — `ids` na ordem final desejada (mesmo espaço/categoria). */
export async function reorderSitePackages(ids: string[]): Promise<void> {
  const space = await getActiveSpaceId();
  await prisma.$transaction(
    ids.map((id, index) =>
      prisma.sitePackage.updateMany({
        where: { id, tenantId: TENANT_ID, space },
        data: { sortOrder: index },
      }),
    ),
  );
}

export interface DeleteSitePackageResult {
  /** "deleted": removido de vez (nunca teve histórico comercial).
   *  "archived": tinha Deal/ContractedService/Payment vinculado — o registro
   *  foi arquivado (deletedAt + active=false) em vez de apagado, pra
   *  preservar o histórico (item 4 do briefing Combos Site). */
  mode: "deleted" | "archived";
}

/** Exclusão do painel: hard delete só quando o pacote nunca foi referenciado
 *  por dado comercial (Deal, ContractedService ou Payment de checkout) —
 *  nesses casos, arquiva em vez de apagar. Sempre idempotente pro chamador:
 *  nunca falha por "já tinha histórico", só muda o efeito. */
export async function deleteSitePackage(
  id: string,
): Promise<DeleteSitePackageResult> {
  const space = await getActiveSpaceId();
  const existing = await prisma.sitePackage.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Pacote não encontrado");

  const [dealCount, contractedCount, paymentCount] = await Promise.all([
    prisma.deal.count({ where: { sitePackageId: id } }),
    prisma.contractedService.count({ where: { sitePackageId: id } }),
    prisma.payment.count({
      where: {
        reference: { startsWith: "sitepkgcheckout:", endsWith: `:${id}` },
      },
    }),
  ]);

  if (dealCount > 0 || contractedCount > 0 || paymentCount > 0) {
    await prisma.sitePackage.update({
      where: { id },
      data: { deletedAt: new Date(), active: false },
    });
    return { mode: "archived" };
  }

  await prisma.sitePackage.delete({ where: { id } });
  return { mode: "deleted" };
}

// ---------------------------------------------------------------------------
// Leitura pública (sem sessão) — usada pelo GET /api/public/site-packages e
// pelo fluxo de checkout/lead pra recalcular preço a partir do banco.
// ---------------------------------------------------------------------------

export async function listPublicSitePackages(filters: {
  placement?: SitePackagePlacement;
  category?: SitePackageCategory;
  space?: string;
  /** Só estes pacotes (páginas de produto); vazio = nenhum, nunca "todos". */
  slugs?: readonly string[];
}): Promise<PublicSitePackageDTO[]> {
  if (filters.slugs && filters.slugs.length === 0) return [];
  const where: Prisma.SitePackageWhereInput = {
    tenantId: TENANT_ID,
    space: filters.space ?? "marketing",
    deletedAt: null,
    active: true,
  };
  if (filters.placement) where.placements = { has: filters.placement };
  if (filters.category) where.category = filters.category;
  if (filters.slugs) where.slug = { in: [...filters.slugs] };
  const rows = await prisma.sitePackage.findMany({
    where,
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: withCombo,
  });
  return rows.map(toPublicSitePackageDTO);
}

/** Pacote ativo por id, com Combo — base pra qualquer recomputo de preço no
 *  backend (checkout, lead). Retorna `null` se inativo/inexistente. */
export async function getActiveSitePackageById(
  id: string,
  space = "marketing",
): Promise<SitePackageWithCombo | null> {
  return prisma.sitePackage.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null, active: true },
    include: withCombo,
  });
}
