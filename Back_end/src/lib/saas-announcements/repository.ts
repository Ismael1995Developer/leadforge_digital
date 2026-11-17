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
import { ANNOUNCEMENT_OWNER } from "./owner";
import {
  rankAnnouncements,
  selectAnnouncements,
  selectNews,
  type AnnouncementRow,
} from "./select";
import type {
  AdminAnnouncementDTO,
  BridgeCommunicationsDTO,
  FlowAnnouncementDTO,
  FlowNewsDTO,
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
  action: "created" | "updated" | "deleted",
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
  const row = await db.saasAnnouncement.create({
    data: {
      ...ANNOUNCEMENT_OWNER,
      kind: input.kind,
      format: input.format,
      status: input.status,
      title: input.title,
      body: input.body,
      bodyHtml: input.bodyHtml ?? null,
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
  const row = await db.saasAnnouncement.update({
    where: { id },
    data: {
      kind: input.kind,
      format: input.format,
      status: input.status,
      title: input.title,
      body: input.body,
      bodyHtml: input.bodyHtml ?? null,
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
