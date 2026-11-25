/**
 * Persistência da ficha e da versão comercial do módulo.
 * Não cria cobrança, não mexe em plano e não grava custo interno.
 */

import { ConflictError, NotFoundError } from "@backend/lib/api-errors";
import type { Prisma, PrismaClient } from "@prisma/client";
import { MARKETPLACE_DRAFTS } from "./catalog";
import type { ModulePublish, ModuleWrite } from "./validation";
import {
  MarketplaceRuleError,
  publishDraft,
  saveDraft,
  toPublicModule,
  type CommercialVersion,
  type LimitMetric,
  type MarketplaceAvailability,
  type ModuleCommercialState,
  type PriceStage,
  type PublicModuleCard,
} from "./versioning";

type Db = PrismaClient | Prisma.TransactionClient;
type Writer = PrismaClient;

interface VersionRow {
  versionNumber: number;
  status: string;
  monthlyCents: number | null;
  yearlyCents: number | null;
  priceStage: string;
  limits: Prisma.JsonValue;
  publishedAt: Date | null;
}

interface AuditRow {
  action: string;
  reason: string;
  createdAt: Date;
}

interface ModuleRow {
  id: string;
  moduleKey: string;
  slug: string;
  commercialName: string;
  shortDescription: string;
  category: string;
  availability: string;
  visible: boolean;
  versions: VersionRow[];
  audits: AuditRow[];
}

export interface AdminModuleRecord {
  moduleKey: string;
  slug: string;
  commercialName: string;
  shortDescription: string;
  category: string;
  availability: string;
  visible: boolean;
  purchasable: false;
  versionNumber: number;
  versionStatus: "draft" | "published";
  monthlyCents: number | null;
  yearlyCents: number | null;
  priceStage: PriceStage;
  limits: LimitMetric[];
  publishedVersionNumber: number | null;
  audits: { action: string; reason: string; createdAt: string }[];
}

function asLimits(value: Prisma.JsonValue): LimitMetric[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const row = item as Record<string, unknown>;
    if (typeof row.metric !== "string") return [];
    if (
      typeof row.included !== "number" ||
      typeof row.unlimited !== "boolean"
    ) {
      return [];
    }
    return [
      { metric: row.metric, included: row.included, unlimited: row.unlimited },
    ];
  });
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function asStage(value: string): PriceStage {
  if (value === "internal_test" || value === "approved") return value;
  return "draft";
}

function toState(row: ModuleRow): ModuleCommercialState {
  return {
    availability: row.availability as MarketplaceAvailability,
    visible: row.visible,
    versions: row.versions.map(
      (version): CommercialVersion => ({
        versionNumber: version.versionNumber,
        status: version.status === "published" ? "published" : "draft",
        monthlyCents: version.monthlyCents,
        yearlyCents: version.yearlyCents,
        priceStage: asStage(version.priceStage),
        limits: asLimits(version.limits),
      }),
    ),
  };
}

function snapshot(row: ModuleRow) {
  const latest = row.versions.at(-1);
  return {
    moduleKey: row.moduleKey,
    availability: row.availability,
    visible: row.visible,
    versionNumber: latest?.versionNumber ?? null,
    versionStatus: latest?.status ?? null,
    monthlyCents: latest?.monthlyCents ?? null,
    yearlyCents: latest?.yearlyCents ?? null,
    priceStage: latest?.priceStage ?? null,
    limits: latest ? asLimits(latest.limits) : [],
  };
}

function toAdmin(row: ModuleRow): AdminModuleRecord {
  const latest = row.versions.at(-1);
  const published = [...row.versions]
    .reverse()
    .find((version) => version.status === "published");
  return {
    moduleKey: row.moduleKey,
    slug: row.slug,
    commercialName: row.commercialName,
    shortDescription: row.shortDescription,
    category: row.category,
    availability: row.availability,
    visible: row.visible,
    purchasable: false,
    versionNumber: latest?.versionNumber ?? 1,
    versionStatus: latest?.status === "published" ? "published" : "draft",
    monthlyCents: latest?.monthlyCents ?? null,
    yearlyCents: latest?.yearlyCents ?? null,
    priceStage: asStage(latest?.priceStage ?? "draft"),
    limits: latest ? asLimits(latest.limits) : [],
    publishedVersionNumber: published?.versionNumber ?? null,
    audits: row.audits.map((audit) => ({
      action: audit.action,
      reason: audit.reason,
      createdAt: audit.createdAt.toISOString(),
    })),
  };
}

const include = {
  versions: { orderBy: { versionNumber: "asc" as const } },
  audits: {
    orderBy: { createdAt: "desc" as const },
    take: 8,
    select: { action: true, reason: true, createdAt: true },
  },
};

async function productOr404(db: Db, productKey: string) {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) throw new NotFoundError("produto inexistente");
  return product;
}

async function moduleOr404(db: Db, productId: string, moduleKey: string) {
  const row = await db.saasMarketplaceModule.findUnique({
    where: { productId_moduleKey: { productId, moduleKey } },
    include,
  });
  if (!row) throw new NotFoundError("módulo inexistente");
  return row;
}

export async function listMarketplaceModules(
  db: Db,
  productKey: string,
): Promise<AdminModuleRecord[]> {
  const product = await productOr404(db, productKey);
  const rows = await db.saasMarketplaceModule.findMany({
    where: { productId: product.id },
    include,
    orderBy: [{ displayOrder: "asc" }, { commercialName: "asc" }],
  });
  return rows.map(toAdmin);
}

export async function listPublicMarketplaceModules(
  db: Db,
  productKey: string,
): Promise<PublicModuleCard[]> {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) return [];
  const rows = await db.saasMarketplaceModule.findMany({
    where: { productId: product.id, visible: true },
    include,
    orderBy: [{ displayOrder: "asc" }, { commercialName: "asc" }],
  });
  return rows.flatMap((row) => {
    const card = toPublicModule({
      moduleKey: row.moduleKey,
      name: row.commercialName,
      summary: row.shortDescription,
      category: row.category,
      state: toState(row),
    });
    return card ? [card] : [];
  });
}

export async function saveMarketplaceModule(
  db: Writer,
  actorId: string,
  input: ModuleWrite,
): Promise<AdminModuleRecord> {
  const product = await productOr404(db, input.productKey);
  const existing = await db.saasMarketplaceModule.findUnique({
    where: {
      productId_moduleKey: {
        productId: product.id,
        moduleKey: input.moduleKey,
      },
    },
    include,
  });
  const slugTaken = await db.saasMarketplaceModule.findUnique({
    where: { productId_slug: { productId: product.id, slug: input.slug } },
    select: { id: true },
  });
  if (slugTaken && slugTaken.id !== existing?.id) {
    throw new ConflictError("Já existe um módulo com este slug.");
  }
  const before = existing ? snapshot(existing) : null;
  let next;
  try {
    next = saveDraft(
      existing
        ? toState(existing)
        : { availability: "draft", visible: false, versions: [] },
      input,
    );
  } catch (error) {
    if (error instanceof MarketplaceRuleError)
      throw new ConflictError(error.message);
    throw error;
  }
  const latest = next.versions.at(-1);
  if (!latest) throw new ConflictError("Rascunho inválido.");

  const saved = await db.$transaction(async (tx) => {
    const record = existing
      ? await tx.saasMarketplaceModule.update({
          where: { id: existing.id },
          data: {
            slug: input.slug,
            commercialName: input.commercialName,
            shortDescription: input.shortDescription,
            category: input.category,
            availability: next.availability,
            visible: next.visible,
            purchasable: false,
          },
          include,
        })
      : await tx.saasMarketplaceModule.create({
          data: {
            productId: product.id,
            moduleKey: input.moduleKey,
            slug: input.slug,
            commercialName: input.commercialName,
            shortDescription: input.shortDescription,
            category: input.category,
            availability: next.availability,
            visible: next.visible,
            purchasable: false,
          },
          include,
        });
    const current = record.versions.find(
      (version) => version.versionNumber === latest.versionNumber,
    );
    if (current) {
      if (current.status === "published") {
        throw new ConflictError("Versão publicada não pode ser alterada.");
      }
      await tx.saasMarketplaceVersion.update({
        where: { id: current.id },
        data: {
          monthlyCents: latest.monthlyCents,
          yearlyCents: latest.yearlyCents,
          priceStage: latest.priceStage,
          limits: asJson(latest.limits),
        },
      });
    } else {
      await tx.saasMarketplaceVersion.create({
        data: {
          moduleId: record.id,
          versionNumber: latest.versionNumber,
          status: "draft",
          monthlyCents: latest.monthlyCents,
          yearlyCents: latest.yearlyCents,
          priceStage: latest.priceStage,
          limits: asJson(latest.limits),
        },
      });
    }
    const after = await tx.saasMarketplaceModule.findUniqueOrThrow({
      where: { id: record.id },
      include,
    });
    await tx.saasMarketplaceAudit.create({
      data: {
        moduleId: record.id,
        actorUserId: actorId,
        action: existing ? "draft_saved" : "created",
        reason: input.reason,
        before: before ? asJson(before) : undefined,
        after: asJson(snapshot(after)),
      },
    });
    return after;
  });
  return toAdmin(saved);
}

export async function publishMarketplaceModule(
  db: Writer,
  actorId: string,
  input: ModulePublish,
): Promise<AdminModuleRecord> {
  const product = await productOr404(db, input.productKey);
  const existing = await moduleOr404(db, product.id, input.moduleKey);
  const before = snapshot(existing);
  let next;
  try {
    next = publishDraft(toState(existing));
  } catch (error) {
    if (error instanceof MarketplaceRuleError)
      throw new ConflictError(error.message);
    throw error;
  }
  const latest = next.versions.at(-1);
  if (!latest) throw new ConflictError("Rascunho inválido.");
  const current = existing.versions.find(
    (version) => version.versionNumber === latest.versionNumber,
  );
  if (!current || current.status === "published") {
    throw new ConflictError("Não há rascunho para publicar.");
  }
  const saved = await db.$transaction(async (tx) => {
    await tx.saasMarketplaceVersion.update({
      where: { id: current.id },
      data: { status: "published", publishedAt: new Date() },
    });
    await tx.saasMarketplaceModule.update({
      where: { id: existing.id },
      data: { visible: true, purchasable: false },
    });
    const after = await tx.saasMarketplaceModule.findUniqueOrThrow({
      where: { id: existing.id },
      include,
    });
    await tx.saasMarketplaceAudit.create({
      data: {
        moduleId: existing.id,
        actorUserId: actorId,
        action: "published",
        reason: input.reason,
        before: asJson(before),
        after: asJson(snapshot(after)),
      },
    });
    return after;
  });
  return toAdmin(saved);
}

/** Insere o catálogo inicial que ainda não existe. Não reescreve ficha salva. */
export async function ensureMarketplaceDrafts(
  db: Writer,
  actorId: string,
  productKey: "erp_juridico",
): Promise<{ created: number }> {
  const product = await productOr404(db, productKey);
  let created = 0;
  for (const item of MARKETPLACE_DRAFTS) {
    const found = await db.saasMarketplaceModule.findUnique({
      where: {
        productId_moduleKey: { productId: product.id, moduleKey: item.key },
      },
      select: { id: true },
    });
    if (found) continue;
    await saveMarketplaceModule(db, actorId, {
      productKey,
      moduleKey: item.key,
      slug: item.key.replace(/\./g, "-"),
      commercialName: item.name,
      shortDescription: item.summary,
      category: item.category,
      availability: "draft",
      visible: false,
      monthlyCents: null,
      yearlyCents: null,
      priceStage: "draft",
      limits: [],
      reason: "Catálogo inicial em rascunho, sem contratação.",
    });
    created += 1;
  }
  return { created };
}
