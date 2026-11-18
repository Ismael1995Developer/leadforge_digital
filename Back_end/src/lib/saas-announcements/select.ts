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
  PublicAnnouncementDTO,
} from "./types";

export interface AnnouncementRow {
  id: string;
  kind: AnnouncementKind;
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
}

export interface SelectionContext {
  now: Date;
  packageCode: string;
  productKey: string;
  dismissedIds: ReadonlySet<string>;
  /** Padrão: só promoções. As novidades têm a própria tela (Feature-020). */
  kind?: AnnouncementKind;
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
    kind: row.kind,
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
