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

import type {
  AnnouncementFormat,
  AnnouncementKind,
  AnnouncementStatus,
  FlowAnnouncementDTO,
} from "./types";

export interface AnnouncementRow {
  id: string;
  kind: AnnouncementKind;
  format: AnnouncementFormat;
  status: AnnouncementStatus;
  title: string;
  body: string;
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

export function selectAnnouncements(
  rows: readonly AnnouncementRow[],
  ctx: SelectionContext,
): FlowAnnouncementDTO[] {
  const chosen: FlowAnnouncementDTO[] = [];
  for (const format of FORMAT_ORDER) {
    const best = rows
      .filter((row) => row.format === format && isEligible(row, ctx))
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];
    if (!best) continue;
    chosen.push({
      id: best.id,
      kind: best.kind,
      format: best.format,
      title: best.title,
      body: best.body,
      linkLabel: best.linkLabel,
      linkUrl: best.linkUrl,
    });
  }
  return chosen;
}
