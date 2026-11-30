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
  MAINTENANCE_HISTORY_DAYS,
  rankAnnouncements,
  selectAnnouncements,
  selectMaintenance,
  selectNews,
  selectPublic,
  type AnnouncementRow,
} from "./select";
import { maintenanceState } from "./schedule";
import type {
  AdminAnnouncementDTO,
  AdminMaintenanceDTO,
  BridgeCommunicationsDTO,
  AnnouncementPlacement,
  FlowAnnouncementDTO,
  FlowNewsDTO,
  MaintenanceTarget,
  PublicAnnouncementDTO,
} from "./types";
import {
  announcementCreateSchema,
  maintenanceCreateSchema,
  type AnnouncementCreate,
  type AnnouncementUpdate,
  type MaintenanceCreate,
  type MaintenanceUpdate,
} from "./validation";

type Db = PrismaClient | Prisma.TransactionClient;

const ACTIVE_OWNER = {
  tenantId: ANNOUNCEMENT_OWNER.tenantId,
  space: ANNOUNCEMENT_OWNER.space,
  deletedAt: null,
} as const;

/**
 * Feature-064: os caminhos genéricos de anúncio (lista, edição, exclusão,
 * imagem) não enxergam o aviso de manutenção, que tem regra e tela próprias.
 */
const NOT_MAINTENANCE = { kind: { not: "MAINTENANCE" } } as const;

function toAdminDTO(row: SaasAnnouncement): AdminAnnouncementDTO {
  return {
    id: row.id,
    // A lista genérica exclui MAINTENANCE (NOT_MAINTENANCE).
    kind: row.kind as AdminAnnouncementDTO["kind"],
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
    where: { ...ACTIVE_OWNER, ...NOT_MAINTENANCE },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  return rows.map(toAdminDTO);
}

async function audit(
  actorId: string,
  action:
    | "created"
    | "updated"
    | "deleted"
    | "image_set"
    | "image_cleared"
    | "activated"
    | "deactivated",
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
    where: { id, ...ACTIVE_OWNER, ...NOT_MAINTENANCE },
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
    where: {
      ...ACTIVE_OWNER,
      OR: [
        { status: "ACTIVE" },
        // Feature-064: manutenção já publicada e depois desligada ou vencida
        // segue no histórico do cliente (`selectMaintenance` corta em 30 dias).
        // Anúncios e novidades continuam exigindo ACTIVE em `isEligible`.
        {
          kind: "MAINTENANCE",
          publishedAt: { not: null },
          endsAt: {
            gt: new Date(now.getTime() - MAINTENANCE_HISTORY_DAYS * 86_400_000),
          },
        },
      ],
    },
    take: 200,
  })) as AnnouncementRow[];
  if (rows.length === 0)
    return { announcements: [], news: [], maintenance: [] };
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
    maintenance: selectMaintenance(rows, ctx),
  };
}

/* ------------------------- Feature-064: manutenção programada ------------------------- */

const MAINTENANCE = { ...ACTIVE_OWNER, kind: "MAINTENANCE" } as const;

function targetOf(products: readonly string[]): MaintenanceTarget {
  return products.length === 0 ? "ALL" : "erp_juridico";
}

const productsOf = (target: MaintenanceTarget): string[] =>
  target === "ALL" ? [] : [target];

function toAdminMaintenance(
  row: SaasAnnouncement,
  now: Date,
): AdminMaintenanceDTO {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    active: row.status === "ACTIVE",
    state: maintenanceState(row, now),
    target: targetOf(row.products),
    // Gravado sempre na criação; o `??` só cobre dado antigo inconsistente.
    maintenanceStartsAt: (
      row.maintenanceStartsAt ?? row.createdAt
    ).toISOString(),
    maintenanceEndsAt: row.maintenanceEndsAt?.toISOString() ?? null,
    showPopup: row.showPopup,
    expiresAt: (row.endsAt ?? row.createdAt).toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    reach: null,
  };
}

/** Avisos de manutenção, do mais novo ao mais antigo (sem os números). */
export async function listMaintenance(
  db: Db,
  now: Date = new Date(),
): Promise<AdminMaintenanceDTO[]> {
  const rows = await db.saasAnnouncement.findMany({
    where: MAINTENANCE,
    orderBy: [{ createdAt: "desc" }],
    take: 100,
  });
  return rows.map((row) => toAdminMaintenance(row, now));
}

async function maintenanceOr404(db: Db, id: string) {
  const row = await db.saasAnnouncement.findFirst({
    where: { id, ...MAINTENANCE },
  });
  if (!row) throw new NotFoundError("aviso de manutenção inexistente");
  return row;
}

/** Ativar exige expiração no futuro: um aviso já vencido não chegaria a ninguém. */
function assertCanActivate(expiresAt: Date, now: Date) {
  if (expiresAt.getTime() <= now.getTime()) {
    throw new BadRequestError("a data de expiração já passou");
  }
}

/**
 * Nova manutenção = novo id (as ciências do aviso anterior não valem para
 * este). Ativo na criação já publica.
 */
export async function createMaintenance(
  db: Db,
  actorId: string,
  input: MaintenanceCreate,
  now: Date = new Date(),
): Promise<AdminMaintenanceDTO> {
  const expiresAt = new Date(input.expiresAt);
  if (input.active) assertCanActivate(expiresAt, now);
  const row = await db.saasAnnouncement.create({
    data: {
      ...ANNOUNCEMENT_OWNER,
      kind: "MAINTENANCE",
      // O LegisPro decide a apresentação; o formato só cumpre a coluna.
      format: "MODAL",
      status: input.active ? "ACTIVE" : "PAUSED",
      title: input.title,
      body: input.body,
      products: productsOf(input.target),
      packages: [],
      placements: [],
      startsAt: null,
      endsAt: expiresAt,
      maintenanceStartsAt: new Date(input.maintenanceStartsAt),
      maintenanceEndsAt: date(input.maintenanceEndsAt),
      showPopup: input.showPopup,
      publishedAt: input.active ? now : null,
      createdById: actorId,
      updatedById: actorId,
    },
  });
  await audit(actorId, input.active ? "activated" : "created", row);
  return toAdminMaintenance(row, now);
}

/**
 * Edita o mesmo aviso (mesmo id: quem já deu ciência não vê de novo). Ativar
 * pela primeira vez grava `publishedAt`; reativar nunca o troca.
 */
export async function updateMaintenance(
  db: Db,
  actorId: string,
  id: string,
  patch: MaintenanceUpdate,
  now: Date = new Date(),
): Promise<AdminMaintenanceDTO> {
  const current = await maintenanceOr404(db, id);
  const merged = maintenanceCreateSchema.safeParse({
    active: patch.active ?? current.status === "ACTIVE",
    target: patch.target ?? targetOf(current.products),
    title: patch.title ?? current.title,
    body: patch.body ?? current.body,
    maintenanceStartsAt:
      patch.maintenanceStartsAt ??
      (current.maintenanceStartsAt ?? current.createdAt).toISOString(),
    maintenanceEndsAt:
      patch.maintenanceEndsAt === undefined
        ? (current.maintenanceEndsAt?.toISOString() ?? null)
        : patch.maintenanceEndsAt,
    showPopup: patch.showPopup ?? current.showPopup,
    expiresAt:
      patch.expiresAt ?? (current.endsAt ?? current.createdAt).toISOString(),
  });
  if (!merged.success) throw new BadRequestError("dados inválidos");
  const input = merged.data;
  const expiresAt = new Date(input.expiresAt);
  const wasActive = current.status === "ACTIVE";
  if (input.active && !wasActive) assertCanActivate(expiresAt, now);
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: {
      status: input.active ? "ACTIVE" : "PAUSED",
      title: input.title,
      body: input.body,
      products: productsOf(input.target),
      endsAt: expiresAt,
      maintenanceStartsAt: new Date(input.maintenanceStartsAt),
      maintenanceEndsAt: date(input.maintenanceEndsAt),
      showPopup: input.showPopup,
      publishedAt: current.publishedAt ?? (input.active ? now : null),
      updatedById: actorId,
    },
  });
  const action =
    input.active === wasActive
      ? "updated"
      : input.active
        ? "activated"
        : "deactivated";
  await audit(actorId, action, row);
  return toAdminMaintenance(row, now);
}

/**
 * Liga ou desliga sem tocar no conteúdo. Repetir o mesmo valor não muda nada
 * nem gera trilha (duplo clique). Desligar para as exibições novas e preserva
 * o histórico e as ciências.
 */
export async function setMaintenanceActive(
  db: Db,
  actorId: string,
  id: string,
  active: boolean,
  now: Date = new Date(),
): Promise<AdminMaintenanceDTO> {
  const current = await maintenanceOr404(db, id);
  const wasActive = current.status === "ACTIVE";
  if (wasActive === active) return toAdminMaintenance(current, now);
  if (active) {
    assertCanActivate(current.endsAt ?? current.createdAt, now);
  }
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: {
      status: active ? "ACTIVE" : "PAUSED",
      publishedAt: current.publishedAt ?? (active ? now : null),
      updatedById: actorId,
    },
  });
  await audit(actorId, active ? "activated" : "deactivated", row);
  return toAdminMaintenance(row, now);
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
