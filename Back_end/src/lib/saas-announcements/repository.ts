/**
 * Anúncios do SaaS: gestão pela agência e leitura pelo cliente (Feature-019.6).
 *
 * - Gestão (`requireMasterAdmin` na borda): criar, editar, pausar e apagar
 *   (soft delete). Sempre no dono da agência (`ANNOUNCEMENT_OWNER`).
 * - Cliente (`/flow`): o servidor seleciona pelo pacote e produto DA
 *   ORGANIZAÇÃO DA SESSÃO e devolve só o necessário para exibir. O cliente só
 *   dispensa o próprio anúncio, por usuário.
 */

import type { Prisma, PrismaClient, SaasAnnouncement } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";
import {
  loadFlowSegment,
  loadProductSegment,
} from "@backend/lib/saas-quota/account";

import { buildAnnouncementFrame } from "./html";
import {
  ANNOUNCEMENT_IMAGE_DIR,
  ANNOUNCEMENT_IMAGE_MAX_BYTES,
  announcementImageUrl,
  IMAGE_MIME_BY_EXT,
  type AnnouncementEvent,
  type PublicPosition,
} from "./media";
import { deleteUpload, saveUpload } from "@backend/lib/uploads/storage";
import {
  detectLogoFormat,
  LOGO_FORMATS_LABEL,
} from "@backend/lib/uploads/logo-image";
import { ANNOUNCEMENT_OWNER } from "./owner";
import {
  rankAnnouncements,
  selectAnnouncements,
  selectNews,
  selectPublic,
  type AnnouncementRow,
} from "./select";
import type {
  AdminAnnouncementDTO,
  BridgeCommunicationsDTO,
  AnnouncementPlacement,
  FlowAnnouncementDTO,
  FlowNewsDTO,
  PublicAnnouncementDTO,
} from "./types";
import {
  announcementCreateSchema,
  type AnnouncementCreate,
  type AnnouncementUpdate,
} from "./validation";

type Db = PrismaClient | Prisma.TransactionClient;

const ACTIVE_OWNER = {
  tenantId: ANNOUNCEMENT_OWNER.tenantId,
  space: ANNOUNCEMENT_OWNER.space,
  deletedAt: null,
} as const;

function toAdminDTO(row: SaasAnnouncement): AdminAnnouncementDTO {
  return {
    id: row.id,
    kind: row.kind,
    format: row.format,
    status: row.status,
    title: row.title,
    body: row.body,
    bodyHtml: row.bodyHtml,
    frameHtml: row.bodyHtml ? buildAnnouncementFrame(row.bodyHtml) : null,
    placements: row.placements as AnnouncementPlacement[],
    imageUrl: row.imagePath ? announcementImageUrl(row.id) : null,
    couponCode: row.couponCode,
    linkLabel: row.linkLabel,
    linkUrl: row.linkUrl,
    packages: row.packages,
    products: row.products,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAnnouncements(
  db: Db,
): Promise<AdminAnnouncementDTO[]> {
  const rows = await db.saasAnnouncement.findMany({
    where: ACTIVE_OWNER,
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  return rows.map(toAdminDTO);
}

async function audit(
  actorId: string,
  action: "created" | "updated" | "deleted" | "image_set" | "image_cleared",
  row: Pick<SaasAnnouncement, "id" | "format" | "status" | "kind">,
) {
  // Depois do commit; nunca lança. Só ids e enums, sem o texto do anúncio.
  await logCommercialEvent({
    tenantId: ANNOUNCEMENT_OWNER.tenantId,
    space: ANNOUNCEMENT_OWNER.space,
    type: "saas.announcement_changed",
    message: `Anúncio do SaaS ${action}`,
    userId: actorId,
    metadata: {
      action,
      announcementId: row.id,
      format: row.format,
      kind: row.kind,
      status: row.status,
    },
  });
}

const date = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

export async function createAnnouncement(
  db: Db,
  actorId: string,
  input: AnnouncementCreate,
): Promise<AdminAnnouncementDTO> {
  await assertCouponExists(db, input.couponCode);
  const row = await db.saasAnnouncement.create({
    data: {
      ...ANNOUNCEMENT_OWNER,
      kind: input.kind,
      format: input.format,
      status: input.status,
      title: input.title,
      body: input.body,
      bodyHtml: input.bodyHtml ?? null,
      placements: input.placements,
      couponCode: input.couponCode ?? null,
      linkLabel: input.linkLabel ?? null,
      linkUrl: input.linkUrl ?? null,
      packages: input.packages,
      products: input.products,
      startsAt: date(input.startsAt),
      endsAt: date(input.endsAt),
      priority: input.priority,
      createdById: actorId,
      updatedById: actorId,
    },
  });
  await audit(actorId, "created", row);
  return toAdminDTO(row);
}

async function ownedOr404(db: Db, id: string): Promise<SaasAnnouncement> {
  const row = await db.saasAnnouncement.findFirst({
    where: { id, ...ACTIVE_OWNER },
  });
  if (!row) throw new NotFoundError("anúncio inexistente");
  return row;
}

export async function updateAnnouncement(
  db: Db,
  actorId: string,
  id: string,
  patch: AnnouncementUpdate,
): Promise<AdminAnnouncementDTO> {
  const current = await ownedOr404(db, id);
  // O resultado inteiro passa pela mesma validação da criação.
  const merged = announcementCreateSchema.safeParse({
    kind: patch.kind ?? current.kind,
    format: patch.format ?? current.format,
    status: patch.status ?? current.status,
    title: patch.title ?? current.title,
    body: patch.body ?? current.body,
    bodyHtml: patch.bodyHtml === undefined ? current.bodyHtml : patch.bodyHtml,
    placements: patch.placements ?? current.placements,
    couponCode:
      patch.couponCode === undefined ? current.couponCode : patch.couponCode,
    linkLabel:
      patch.linkLabel === undefined ? current.linkLabel : patch.linkLabel,
    linkUrl: patch.linkUrl === undefined ? current.linkUrl : patch.linkUrl,
    packages: patch.packages ?? current.packages,
    products: patch.products ?? current.products,
    startsAt:
      patch.startsAt === undefined
        ? (current.startsAt?.toISOString() ?? null)
        : patch.startsAt,
    endsAt:
      patch.endsAt === undefined
        ? (current.endsAt?.toISOString() ?? null)
        : patch.endsAt,
    priority: patch.priority ?? current.priority,
  });
  if (!merged.success) throw new BadRequestError("dados inválidos");
  const input = merged.data;
  await assertCouponExists(db, input.couponCode);
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: {
      kind: input.kind,
      format: input.format,
      status: input.status,
      title: input.title,
      body: input.body,
      bodyHtml: input.bodyHtml ?? null,
      placements: input.placements,
      couponCode: input.couponCode ?? null,
      linkLabel: input.linkLabel ?? null,
      linkUrl: input.linkUrl ?? null,
      packages: input.packages,
      products: input.products,
      startsAt: date(input.startsAt),
      endsAt: date(input.endsAt),
      priority: input.priority,
      updatedById: actorId,
    },
  });
  await audit(actorId, "updated", row);
  return toAdminDTO(row);
}

/** Soft delete: o anúncio some das telas e das listas, o registro fica. */
export async function deleteAnnouncement(
  db: Db,
  actorId: string,
  id: string,
): Promise<void> {
  await ownedOr404(db, id);
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: { deletedAt: new Date(), status: "PAUSED", updatedById: actorId },
  });
  await audit(actorId, "deleted", row);
}

/**
 * O que a organização da sessão deve ver agora. `null` quando o tenant não é
 * de uma organização SaaS (a rota recusa).
 */
export async function listFlowAnnouncements(
  db: PrismaClient,
  input: { tenantId: string; userId: string; now?: Date },
): Promise<FlowAnnouncementDTO[] | null> {
  const now = input.now ?? new Date();
  const segment = await loadFlowSegment(input.tenantId, now);
  if (!segment) return null;

  const rows = await db.saasAnnouncement.findMany({
    where: { ...ACTIVE_OWNER, status: "ACTIVE" },
    take: 200,
  });
  if (rows.length === 0) return [];
  const dismissed = await db.saasAnnouncementDismissal.findMany({
    where: {
      userId: input.userId,
      announcementId: { in: rows.map((row) => row.id) },
    },
    select: { announcementId: true },
  });
  return selectAnnouncements(rows as AnnouncementRow[], {
    now,
    packageCode: segment.packageCode,
    productKey: segment.productKey,
    dismissedIds: new Set(dismissed.map((d) => d.announcementId)),
  });
}

/** Dispensa para o próprio usuário. Idempotente; id inexistente é 404. */
export async function dismissAnnouncement(
  db: PrismaClient,
  input: { userId: string; announcementId: string },
): Promise<void> {
  const row = await db.saasAnnouncement.findFirst({
    where: { id: input.announcementId, ...ACTIVE_OWNER },
    select: { id: true },
  });
  if (!row) throw new NotFoundError("anúncio inexistente");
  await db.saasAnnouncementDismissal.createMany({
    data: [{ announcementId: row.id, userId: input.userId }],
    skipDuplicates: true,
  });
}

/** Novidades que o usuário vê agora, com o que já leu. `null` fora do SaaS. */
export async function listFlowNews(
  db: PrismaClient,
  input: { tenantId: string; userId: string; now?: Date },
): Promise<{ items: FlowNewsDTO[]; unread: number } | null> {
  const now = input.now ?? new Date();
  const segment = await loadFlowSegment(input.tenantId, now);
  if (!segment) return null;

  const rows = await db.saasAnnouncement.findMany({
    where: { ...ACTIVE_OWNER, status: "ACTIVE", kind: "NEWS" },
    take: 200,
  });
  if (rows.length === 0) return { items: [], unread: 0 };
  const read = await db.saasAnnouncementDismissal.findMany({
    where: {
      userId: input.userId,
      announcementId: { in: rows.map((row) => row.id) },
    },
    select: { announcementId: true },
  });
  const items = selectNews(rows as AnnouncementRow[], {
    now,
    packageCode: segment.packageCode,
    productKey: segment.productKey,
    readIds: new Set(read.map((r) => r.announcementId)),
  });
  return { items, unread: items.filter((i) => !i.read).length };
}

/** Marca como lidas, para o próprio usuário, as novidades que ele vê agora. */
export async function markNewsRead(
  db: PrismaClient,
  input: { tenantId: string; userId: string; now?: Date },
): Promise<number> {
  const news = await listFlowNews(db, input);
  if (!news) return 0;
  const unread = news.items.filter((i) => !i.read);
  if (unread.length === 0) return 0;
  const result = await db.saasAnnouncementDismissal.createMany({
    data: unread.map((i) => ({ announcementId: i.id, userId: input.userId })),
    skipDuplicates: true,
  });
  return result.count;
}

/** Teto da lista que a ponte devolve; a tela do LegisPro mostra um por formato. */
const BRIDGE_ANNOUNCEMENT_LIMIT = 30;

/**
 * Avisos e novidades de uma organização num produto, para a ponte do LegisPro
 * (Bug-033). A organização e o produto vêm da rota de máquina (slug conferido
 * e vínculo com o produto); o pacote é o DAQUELE produto. Mesma regra de
 * elegibilidade do `/flow` (status, janela, pacote, produto). Sem dispensa nem
 * leitura: o usuário do LegisPro não existe no LeadForge, então o LegisPro
 * guarda as duas coisas e filtra do lado dele.
 */
export async function listBridgeCommunications(
  db: PrismaClient,
  input: { organizationId: string; productKey: SaasProductKey; now?: Date },
): Promise<BridgeCommunicationsDTO> {
  const now = input.now ?? new Date();
  const segment = await loadProductSegment(
    input.organizationId,
    input.productKey,
    now,
  );
  const rows = (await db.saasAnnouncement.findMany({
    where: { ...ACTIVE_OWNER, status: "ACTIVE" },
    take: 200,
  })) as AnnouncementRow[];
  if (rows.length === 0) return { announcements: [], news: [] };
  const ctx = {
    now,
    packageCode: segment.packageCode,
    productKey: segment.productKey,
  };
  return {
    announcements: rankAnnouncements(rows, {
      ...ctx,
      dismissedIds: new Set(),
    }).slice(0, BRIDGE_ANNOUNCEMENT_LIMIT),
    news: selectNews(rows, { ...ctx, readIds: new Set() }).map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      linkLabel: item.linkLabel,
      linkUrl: item.linkUrl,
      publishedAt: item.publishedAt,
    })),
  };
}

/* ------------------------- Feature-038.4: mídia, público e métricas ------------------------- */

/** O cupom promovido precisa existir (e não estar apagado) ao salvar o anúncio. */
async function assertCouponExists(db: Db, code: string | null | undefined) {
  if (!code) return;
  const coupon = await db.saasCoupon.findFirst({
    where: { code, deletedAt: null },
    select: { id: true },
  });
  if (!coupon) throw new BadRequestError("cupom inexistente");
}

/**
 * Grava a imagem do anúncio. O formato vem dos BYTES (só PNG, JPG ou WebP; SVG
 * é recusado), o tamanho é limitado e a extensão gravada é a do formato real.
 * Troca apaga o arquivo anterior.
 */
export async function setAnnouncementImage(
  db: Db,
  actorId: string,
  id: string,
  file: File,
): Promise<AdminAnnouncementDTO> {
  const current = await ownedOr404(db, id);
  if (file.size > ANNOUNCEMENT_IMAGE_MAX_BYTES) {
    throw new BadRequestError("Imagem muito grande (máx. 2MB).");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = detectLogoFormat(bytes);
  if (!format) {
    throw new BadRequestError(`Envie uma imagem ${LOGO_FORMATS_LABEL}.`);
  }
  const saved = await saveUpload(
    new File([bytes], `anuncio${format.ext}`, { type: format.mime }),
    ANNOUNCEMENT_IMAGE_DIR,
  );
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: { imagePath: saved.filePath, updatedById: actorId },
  });
  if (current.imagePath) await deleteUpload(current.imagePath);
  await audit(actorId, "image_set", row);
  return toAdminDTO(row);
}

export async function clearAnnouncementImage(
  db: Db,
  actorId: string,
  id: string,
): Promise<AdminAnnouncementDTO> {
  const current = await ownedOr404(db, id);
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: { imagePath: null, updatedById: actorId },
  });
  if (current.imagePath) await deleteUpload(current.imagePath);
  await audit(actorId, "image_cleared", row);
  return toAdminDTO(row);
}

/**
 * Caminho e tipo da imagem de um anúncio NO AR (rota pública). Rascunho,
 * pausado ou apagado não vaza a imagem.
 */
export async function getPublicAnnouncementImage(
  db: Db,
  id: string,
  now: Date = new Date(),
): Promise<{ path: string; mime: string } | null> {
  const row = await db.saasAnnouncement.findFirst({
    where: { id, ...ACTIVE_OWNER, status: "ACTIVE", imagePath: { not: null } },
    select: { imagePath: true, startsAt: true, endsAt: true },
  });
  if (!row?.imagePath) return null;
  if (row.startsAt && row.startsAt > now) return null;
  if (row.endsAt && row.endsAt <= now) return null;
  const ext = row.imagePath.slice(row.imagePath.lastIndexOf(".")).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  return mime ? { path: row.imagePath, mime } : null;
}

/** Anúncios públicos de um produto e posição (LANDING, PLANS, UPGRADE). */
export async function listPublicAnnouncements(
  db: Db,
  input: { productKey: SaasProductKey; position: PublicPosition; now?: Date },
): Promise<PublicAnnouncementDTO[]> {
  const rows = await db.saasAnnouncement.findMany({
    where: { ...ACTIVE_OWNER, status: "ACTIVE", kind: "PROMO" },
    take: 200,
  });
  return selectPublic(rows as AnnouncementRow[], {
    now: input.now ?? new Date(),
    productKey: input.productKey,
    position: input.position,
  });
}

const dayOf = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/**
 * Conta uma impressão ou um clique do anúncio no dia. Só o número: sem IP, sem
 * usuário, sem organização. Anúncio que não está no ar não conta (devolve
 * `false`). Nunca lança.
 */
export async function recordAnnouncementEvent(
  db: Db,
  id: string,
  event: AnnouncementEvent,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const row = await db.saasAnnouncement.findFirst({
      where: { id, ...ACTIVE_OWNER, status: "ACTIVE" },
      select: { id: true },
    });
    if (!row) return false;
    const day = dayOf(now);
    await db.saasAnnouncementStat.upsert({
      where: { announcementId_day: { announcementId: row.id, day } },
      create: {
        announcementId: row.id,
        day,
        impressions: event === "impression" ? 1 : 0,
        clicks: event === "click" ? 1 : 0,
      },
      update:
        event === "impression"
          ? { impressions: { increment: 1 } }
          : { clicks: { increment: 1 } },
    });
    return true;
  } catch {
    return false;
  }
}

export interface AnnouncementStatRow {
  id: string;
  title: string;
  status: string;
  placements: string[];
  couponCode: string | null;
  impressions: number;
  clicks: number;
  /** Cliques sobre impressões (0 quando não houve impressão). */
  ctr: number;
}

/** Métricas dos últimos `days` dias, por anúncio (inclui os sem movimento). */
export async function announcementStats(
  db: Db,
  days = 30,
  now: Date = new Date(),
): Promise<AnnouncementStatRow[]> {
  const since = dayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
  const rows = await db.saasAnnouncement.findMany({
    where: { ...ACTIVE_OWNER, kind: "PROMO" },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      stats: {
        where: { day: { gte: since } },
        select: { impressions: true, clicks: true },
      },
    },
  });
  return rows.map((row) => {
    const impressions = row.stats.reduce((n, x) => n + x.impressions, 0);
    const clicks = row.stats.reduce((n, x) => n + x.clicks, 0);
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      placements: row.placements,
      couponCode: row.couponCode,
      impressions,
      clicks,
      ctr: impressions > 0 ? clicks / impressions : 0,
    };
  });
}
