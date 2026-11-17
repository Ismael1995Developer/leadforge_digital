/**
 * Resultados do Crescimento (Feature-038.5): funil por produto, custo do
 * benefício, comissões, cupons e anúncios, numa janela de dias. Só leitura,
 * agregada no servidor; nada de dado pessoal (nem o e-mail de quem foi
 * indicado). O funil conta o que aconteceu NA JANELA:
 *
 *   acessos ao link → cadastros indicados → pagaram → aprovadas
 *
 * `canceladas` e `recusadas` mostram onde a indicação se perde.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { announcementStats } from "@backend/lib/saas-announcements/repository";
import { GROWTH_PRODUCTS } from "./growth";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
export const RESULTS_MAX_DAYS = 365;

export interface ProductFunnel {
  productKey: string;
  signups: number;
  /** Pagaram a primeira cobrança (elegíveis, aprovadas ou depois canceladas). */
  paid: number;
  approved: number;
  canceled: number;
  rejected: number;
  rejectedByReason: Record<string, number>;
}

export interface TopCode {
  code: string;
  kind: "REFERRAL" | "AFFILIATE";
  label: string;
  clicks: number;
  signups: number;
  approved: number;
}

export interface GrowthResultsDTO {
  days: number;
  since: string;
  /** Acessos ao link na janela (o link não grava o produto, só o código). */
  clicks: number;
  funnel: ProductFunnel[];
  rewards: {
    /** Crédito emitido na janela, em centavos. */
    creditIssuedCents: number;
    /** Crédito devolvido por estorno na janela, em centavos. */
    creditReversedCents: number;
    /** Crédito ainda disponível em todas as carteiras, em centavos. */
    creditOutstandingCents: number;
    commissionsAvailableCents: number;
    commissionsPaidCents: number;
    commissionsReversedCents: number;
  };
  topCodes: TopCode[];
  coupons: { code: string; redemptions: number }[];
  announcements: {
    impressions: number;
    clicks: number;
    ctr: number;
    items: {
      id: string;
      title: string;
      impressions: number;
      clicks: number;
      ctr: number;
    }[];
  };
}

/** Janela válida: inteiro de 1 a 365 (padrão 30). */
export function parseWindowDays(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return 30;
  return Math.min(n, RESULTS_MAX_DAYS);
}

export async function growthResults(
  db: Db,
  days = 30,
  now: Date = new Date(),
): Promise<GrowthResultsDTO> {
  const since = new Date(now.getTime() - days * DAY_MS);
  const sinceDay = new Date(
    Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()),
  );

  const [
    attributions,
    clicks,
    credit,
    outstanding,
    commissions,
    redemptions,
    ann,
  ] = await Promise.all([
    db.saasReferralAttribution.findMany({
      where: { createdAt: { gte: since } },
      select: {
        productKey: true,
        status: true,
        eligibleAt: true,
        rejectReason: true,
        code: {
          select: {
            code: true,
            kind: true,
            affiliateName: true,
            organization: { select: { name: true } },
          },
        },
      },
      take: 20_000,
    }),
    db.saasReferralClick.findMany({
      where: { day: { gte: sinceDay } },
      select: { count: true, code: { select: { code: true } } },
    }),
    db.saasCreditLedgerEntry.groupBy({
      by: ["kind"],
      where: {
        createdAt: { gte: since },
        kind: { in: ["referral_reward", "referral_reversal"] },
      },
      _sum: { amountCents: true },
    }),
    db.saasCreditWallet.aggregate({ _sum: { balanceCents: true } }),
    db.saasAffiliateCommission.groupBy({
      by: ["status"],
      where: { createdAt: { gte: since } },
      _sum: { amountCents: true },
    }),
    db.saasCouponRedemption.groupBy({
      by: ["couponId"],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
    }),
    announcementStats(db, days, now),
  ]);

  const byProduct = new Map<string, ProductFunnel>();
  const funnelOf = (productKey: string) => {
    let f = byProduct.get(productKey);
    if (!f) {
      f = {
        productKey,
        signups: 0,
        paid: 0,
        approved: 0,
        canceled: 0,
        rejected: 0,
        rejectedByReason: {},
      };
      byProduct.set(productKey, f);
    }
    return f;
  };
  for (const key of GROWTH_PRODUCTS) funnelOf(key);

  const topByCode = new Map<string, TopCode>();
  const codeOf = (a: (typeof attributions)[number]) => {
    let top = topByCode.get(a.code.code);
    if (!top) {
      top = {
        code: a.code.code,
        kind: a.code.kind,
        label:
          a.code.kind === "AFFILIATE"
            ? (a.code.affiliateName ?? "Afiliado")
            : (a.code.organization?.name ?? "Cliente"),
        clicks: 0,
        signups: 0,
        approved: 0,
      };
      topByCode.set(a.code.code, top);
    }
    return top;
  };

  for (const a of attributions) {
    const f = funnelOf(a.productKey ?? "desconhecido");
    const top = codeOf(a);
    if (a.status === "REJECTED") {
      f.rejected += 1;
      const reason = a.rejectReason ?? "OUTRO";
      f.rejectedByReason[reason] = (f.rejectedByReason[reason] ?? 0) + 1;
      continue; // recusada não entra no funil
    }
    f.signups += 1;
    top.signups += 1;
    if (a.eligibleAt || a.status === "CONVERTED" || a.status === "APPROVED") {
      f.paid += 1;
    }
    if (a.status === "APPROVED" || a.status === "CONVERTED") {
      f.approved += 1;
      top.approved += 1;
    }
    if (a.status === "CANCELED") f.canceled += 1;
  }

  // Acessos: por código (o produto do link não é gravado, só o código).
  const clicksByCode = new Map<string, number>();
  let totalClicks = 0;
  for (const c of clicks) {
    totalClicks += c.count;
    clicksByCode.set(
      c.code.code,
      (clicksByCode.get(c.code.code) ?? 0) + c.count,
    );
  }
  for (const [code, n] of clicksByCode) {
    const top = topByCode.get(code);
    if (top) top.clicks = n;
  }
  const funnel = [...byProduct.values()].sort((a, b) =>
    a.productKey.localeCompare(b.productKey),
  );

  const sum = (
    rows: {
      kind?: string;
      status?: string;
      _sum: { amountCents: number | null };
    }[],
    key: string,
  ) =>
    rows
      .filter((r) => r.kind === key || r.status === key)
      .reduce((n, r) => n + (r._sum.amountCents ?? 0), 0);

  const couponIds = redemptions.map((r) => r.couponId);
  const coupons = couponIds.length
    ? await db.saasCoupon.findMany({
        where: { id: { in: couponIds } },
        select: { id: true, code: true },
      })
    : [];
  const codeByCoupon = new Map(coupons.map((c) => [c.id, c.code]));

  const annTotals = ann.reduce(
    (t, a) => ({
      impressions: t.impressions + a.impressions,
      clicks: t.clicks + a.clicks,
    }),
    { impressions: 0, clicks: 0 },
  );

  return {
    days,
    since: since.toISOString(),
    clicks: totalClicks,
    funnel,
    rewards: {
      creditIssuedCents: sum(credit, "referral_reward"),
      creditReversedCents: Math.abs(sum(credit, "referral_reversal")),
      creditOutstandingCents: outstanding._sum.balanceCents ?? 0,
      commissionsAvailableCents: sum(commissions, "AVAILABLE"),
      commissionsPaidCents: sum(commissions, "PAID"),
      commissionsReversedCents: sum(commissions, "REVERSED"),
    },
    topCodes: [...topByCode.values()]
      .sort((a, b) => b.approved - a.approved || b.signups - a.signups)
      .slice(0, 10),
    coupons: redemptions
      .map((r) => ({
        code: codeByCoupon.get(r.couponId) ?? "—",
        redemptions: r._count._all,
      }))
      .sort((a, b) => b.redemptions - a.redemptions)
      .slice(0, 10),
    announcements: {
      impressions: annTotals.impressions,
      clicks: annTotals.clicks,
      ctr:
        annTotals.impressions > 0
          ? annTotals.clicks / annTotals.impressions
          : 0,
      items: ann
        .filter((a) => a.impressions > 0 || a.clicks > 0)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 10)
        .map(({ id, title, impressions, clicks, ctr }) => ({
          id,
          title,
          impressions,
          clicks,
          ctr,
        })),
    },
  };
}
