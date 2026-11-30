/**
 * Quem vê qual anúncio (Feature-019.6). Função pura: o servidor aplica esta
 * regra com o pacote e o produto DA ORGANIZAÇÃO DA SESSÃO, nunca com dado do
 * cliente.
 *
 * Regras:
 *  - só `ACTIVE`, não apagado e dentro da janela (`startsAt` ≤ agora < `endsAt`);
 *  - `packages`/`products` vazios = todos; senão precisa conter o da organização;
 *  - já dispensado pelo usuário não volta;
 *  - no máximo UM por formato (faixa, cartão, popup), para não atrapalhar:
 *    o de maior prioridade e, no empate, o mais novo.
 */

import { buildAnnouncementFrame } from "./html";
import { announcementImageUrl } from "./media";
import { scheduleState } from "./schedule";
import type {
  AnnouncementFormat,
  AnnouncementKind,
  AnnouncementStatus,
  FlowAnnouncementDTO,
  FlowNewsDTO,
  MaintenanceNoticeDTO,
  MaintenanceReach,
  PublicAnnouncementDTO,
} from "./types";

export interface AnnouncementRow {
  id: string;
  /** Feature-064: `MAINTENANCE` só sai por `selectMaintenance`. */
  kind: AnnouncementKind | "MAINTENANCE";
  format: AnnouncementFormat;
  status: AnnouncementStatus;
  title: string;
  body: string;
  bodyHtml?: string | null;
  imagePath?: string | null;
  placements?: readonly string[];
  couponCode?: string | null;
  linkLabel: string | null;
  linkUrl: string | null;
  packages: readonly string[];
  products: readonly string[];
  startsAt: Date | null;
  endsAt: Date | null;
  priority: number;
  createdAt: Date;
  deletedAt: Date | null;
  maintenanceStartsAt?: Date | null;
  maintenanceEndsAt?: Date | null;
  showPopup?: boolean;
  publishedAt?: Date | null;
}

export interface SelectionContext {
  now: Date;
  packageCode: string;
  productKey: string;
  dismissedIds: ReadonlySet<string>;
  /** Padrão: só promoções. As novidades têm a própria tela (Feature-020). */
  kind?: AnnouncementRow["kind"];
  /** Posição (Feature-038.4); padrão `DASHBOARD`, o painel do cliente. */
  placement?: string;
}

const FORMAT_ORDER: AnnouncementFormat[] = ["STRIP", "CORNER", "MODAL"];

export function isEligible(
  row: AnnouncementRow,
  ctx: SelectionContext,
): boolean {
  if (row.deletedAt !== null || row.status !== "ACTIVE") return false;
  if (row.kind !== (ctx.kind ?? "PROMO")) return false;
  // Mesma regra de datas que o painel administrativo mostra (Bug-036).
  if (scheduleState(row, ctx.now) !== "LIVE") return false;
  if (row.packages.length > 0 && !row.packages.includes(ctx.packageCode)) {
    return false;
  }
  if (row.products.length > 0 && !row.products.includes(ctx.productKey)) {
    return false;
  }
  // Feature-038.4: posição. Sem `placement` no contexto vale o painel.
  if (!effectivePlacements(row).includes(ctx.placement ?? "DASHBOARD")) {
    return false;
  }
  return !ctx.dismissedIds.has(row.id);
}

const NEWS_LIMIT = 30;

/**
 * Central de novidades: todas as novidades elegíveis (mesma janela e mesma
 * segmentação), da mais nova para a mais antiga, no máximo 30. Diferente dos
 * avisos, não há "um por formato": a central é uma lista. `read` vem das
 * marcações de leitura do usuário.
 */
export function selectNews(
  rows: readonly AnnouncementRow[],
  ctx: Omit<SelectionContext, "kind" | "dismissedIds"> & {
    readIds: ReadonlySet<string>;
  },
): FlowNewsDTO[] {
  const { readIds, ...rest } = ctx;
  return rows
    .filter((row) =>
      isEligible(row, { ...rest, kind: "NEWS", dismissedIds: new Set() }),
    )
    .map((row) => ({ row, at: row.startsAt ?? row.createdAt }))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, NEWS_LIMIT)
    .map(({ row, at }) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      linkLabel: row.linkLabel,
      linkUrl: row.linkUrl,
      publishedAt: at.toISOString(),
      read: readIds.has(row.id),
    }));
}

function toFlowDTO(row: AnnouncementRow): FlowAnnouncementDTO {
  return {
    id: row.id,
    // Só chegam aqui PROMO e NEWS: `isEligible` filtra por `kind`.
    kind: row.kind as AnnouncementKind,
    format: row.format,
    title: row.title,
    body: row.body,
    linkLabel: row.linkLabel,
    linkUrl: row.linkUrl,
    frameHtml: row.bodyHtml ? buildAnnouncementFrame(row.bodyHtml) : null,
    imageUrl: row.imagePath ? announcementImageUrl(row.id) : null,
    couponCode: row.couponCode ?? null,
  };
}

/** Posições efetivas: vazio = só o painel (o comportamento anterior). */
export function effectivePlacements(
  row: Pick<AnnouncementRow, "placements">,
): readonly string[] {
  return row.placements && row.placements.length > 0
    ? row.placements
    : ["DASHBOARD"];
}

/** Anúncios PÚBLICOS de uma posição: só os sem segmentação por pacote. */
export function selectPublic(
  rows: readonly AnnouncementRow[],
  input: { now: Date; productKey: string; position: string },
): PublicAnnouncementDTO[] {
  return rows
    .filter(
      (row) =>
        isEligible(row, {
          now: input.now,
          packageCode: "",
          productKey: input.productKey,
          dismissedIds: new Set(),
          placement: input.position,
        }) &&
        // Público não conhece o plano do visitante: segmentado por pacote fica de fora.
        row.packages.length === 0,
    )
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    )
    .slice(0, 5)
    .map((row) => {
      const dto = toFlowDTO(row);
      return {
        id: dto.id,
        format: dto.format,
        title: dto.title,
        body: dto.body,
        linkLabel: dto.linkLabel,
        linkUrl: dto.linkUrl,
        frameHtml: dto.frameHtml,
        imageUrl: dto.imageUrl,
        couponCode: dto.couponCode,
      };
    });
}

/**
 * Todos os elegíveis, por formato (faixa, cartão, popup) e, dentro dele, por
 * prioridade e do mais novo para o mais antigo. Usado pela ponte do LegisPro
 * (Bug-033), que guarda a dispensa no próprio app e escolhe o primeiro não
 * dispensado de cada formato — a mesma regra de `selectAnnouncements`.
 */
export function rankAnnouncements(
  rows: readonly AnnouncementRow[],
  ctx: SelectionContext,
): FlowAnnouncementDTO[] {
  return FORMAT_ORDER.flatMap((format) =>
    rows
      .filter((row) => row.format === format && isEligible(row, ctx))
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )
      .map(toFlowDTO),
  );
}

const MAINTENANCE_LIMIT = 10;
/** Quanto tempo um aviso encerrado continua no histórico do cliente. */
export const MAINTENANCE_HISTORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Avisos de manutenção de uma organização num produto (Feature-064):
 *
 * - **vigentes** (`live: true`): mesma elegibilidade dos anúncios (ativo,
 *   janela até a expiração, produto). Só estes abrem pop-up;
 * - **histórico** (`live: false`): já publicados (`publishedAt`) e depois
 *   desativados ou expirados há até 30 dias. Desativar ou expirar para as
 *   exibições novas, mas o aviso continua na central do cliente.
 *
 * Sem dispensa: a ciência é guardada por usuário no LegisPro. Ordem: vigentes
 * primeiro (manutenção mais próxima antes), depois o histórico (mais recente
 * antes). Sem `maintenanceStartsAt` (dado ruim) o aviso fica de fora.
 */
export function selectMaintenance(
  rows: readonly AnnouncementRow[],
  ctx: { now: Date; packageCode: string; productKey: string },
): MaintenanceNoticeDTO[] {
  const historySince = ctx.now.getTime() - MAINTENANCE_HISTORY_DAYS * DAY_MS;
  const candidates = rows.filter(
    (row) =>
      row.kind === "MAINTENANCE" &&
      row.deletedAt === null &&
      row.maintenanceStartsAt instanceof Date &&
      (row.products.length === 0 || row.products.includes(ctx.productKey)),
  );
  const live = candidates
    .filter((row) =>
      isEligible(row, { ...ctx, kind: "MAINTENANCE", dismissedIds: new Set() }),
    )
    .sort(
      (a, b) =>
        a.maintenanceStartsAt!.getTime() - b.maintenanceStartsAt!.getTime() ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
  const liveIds = new Set(live.map((row) => row.id));
  const history = candidates
    .filter((row) => {
      if (liveIds.has(row.id) || !row.publishedAt) return false;
      // Expirado: conta a partir da expiração. Desligado antes de expirar:
      // fica enquanto a expiração não tiver passado há mais de 30 dias.
      const end = row.endsAt?.getTime() ?? row.publishedAt.getTime();
      return end > historySince;
    })
    .sort(
      (a, b) =>
        b.maintenanceStartsAt!.getTime() - a.maintenanceStartsAt!.getTime(),
    );
  const toDto = (row: AnnouncementRow, isLive: boolean) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    startsAt: row.maintenanceStartsAt!.toISOString(),
    endsAt: row.maintenanceEndsAt?.toISOString() ?? null,
    showPopup: row.showPopup ?? true,
    publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
    live: isLive,
  });
  return [
    ...live.map((row) => toDto(row, true)),
    ...history.map((row) => toDto(row, false)),
  ].slice(0, MAINTENANCE_LIMIT);
}

/**
 * Junta os números lidos do LegisPro aos avisos (Feature-064). `null` = a
 * ponte não respondeu: a tela diz "indisponível", nunca mostra zero inventado.
 * Aviso sem nenhum recibo ainda tem alcance zero.
 */
export function withMaintenanceReach<T extends { id: string }>(
  items: readonly T[],
  counts: ReadonlyMap<string, { reached: number; acknowledged: number }> | null,
): Array<T & { reach: MaintenanceReach | null }> {
  return items.map((item) => {
    if (!counts) return { ...item, reach: null };
    const c = counts.get(item.id) ?? { reached: 0, acknowledged: 0 };
    const reached = Math.max(c.reached, c.acknowledged);
    return {
      ...item,
      reach: {
        reached,
        acknowledged: c.acknowledged,
        pending: reached - c.acknowledged,
      },
    };
  });
}

export function selectAnnouncements(
  rows: readonly AnnouncementRow[],
  ctx: SelectionContext,
): FlowAnnouncementDTO[] {
  const ranked = rankAnnouncements(rows, ctx);
  return FORMAT_ORDER.flatMap((format) => {
    const best = ranked.find((item) => item.format === format);
    return best ? [best] : [];
  });
}
