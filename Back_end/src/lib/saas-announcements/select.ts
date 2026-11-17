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
import type {
  AnnouncementFormat,
  AnnouncementKind,
  AnnouncementStatus,
  FlowAnnouncementDTO,
  FlowNewsDTO,
} from "./types";

export interface AnnouncementRow {
  id: string;
  kind: AnnouncementKind;
  format: AnnouncementFormat;
  status: AnnouncementStatus;
  title: string;
  body: string;
  bodyHtml?: string | null;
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
}

const FORMAT_ORDER: AnnouncementFormat[] = ["STRIP", "CORNER", "MODAL"];

export function isEligible(
  row: AnnouncementRow,
  ctx: SelectionContext,
): boolean {
  if (row.deletedAt !== null || row.status !== "ACTIVE") return false;
  if (row.kind !== (ctx.kind ?? "PROMO")) return false;
  if (row.startsAt && row.startsAt.getTime() > ctx.now.getTime()) return false;
  if (row.endsAt && row.endsAt.getTime() <= ctx.now.getTime()) return false;
  if (row.packages.length > 0 && !row.packages.includes(ctx.packageCode)) {
    return false;
  }
  if (row.products.length > 0 && !row.products.includes(ctx.productKey)) {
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
  };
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
