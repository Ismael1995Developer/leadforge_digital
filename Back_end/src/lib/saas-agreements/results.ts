/**
 * Indicadores dos convênios (Feature-079). Só leitura e só do Master.
 *
 * O período filtra pela DATA DE ADESÃO: os números dizem como está HOJE o
 * grupo que aderiu nele. Convênios ativos e em negociação são sempre o total
 * atual. Contas internas (`role = "admin"`) e adesões rejeitadas ficam fora.
 *
 * - em teste: concessão vigente e nenhuma cobrança paga;
 * - pagante: assinatura vigente com cobrança paga;
 * - convertida: já pagou alguma vez (o estorno não apaga a conversão);
 * - cancelada: já pagou e não tem mais assinatura em aberto;
 * - receita recorrente: última cobrança paga das assinaturas vigentes, em
 *   valor mensal (anual ÷ 12), já com o desconto e SEM abater o crédito de
 *   indicação. `saas-metrics` não serve: usa o preço de tabela;
 * - descontos: linhas `discount.<resgate>` do cupom do convênio em cobranças
 *   pagas e não estornadas.
 *
 * Nada aqui leva nome, e-mail, OAB ou CPF de cliente.
 */

import type { PrismaClient } from "@prisma/client";
import { safeCell } from "@backend/lib/acessos/export";
import {
  CREDIT_LINE_PREFIX,
  DISCOUNT_LINE_PREFIX,
} from "@backend/lib/saas-billing/adjustments";
import { REVENUE_STATUSES } from "@backend/lib/saas-metrics/compute";
import type { Table } from "@backend/lib/shared/table-export";

import {
  CATEGORY_LABEL,
  STATUS_LABEL,
  displayStatus,
  type AgreementCategory,
  type AgreementDisplayStatus,
} from "./profile";
import { cycleMonths } from "./rules";
import type { AgreementResultsQuery } from "./validation";

const PRODUCT_KEY = "erp_juridico";
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_LIMIT = 5000;
const OVER = new Set(["ended", "refunded", "abandoned", "pending_payment"]);
/** Cobrança que rendeu dinheiro e não foi devolvida inteira. */
const SETTLED = new Set(["paid", "partially_refunded"]);

export interface MemberFact {
  source: string;
  trialEndsAt: Date | null;
  subscriptions: {
    status: string;
    billingCycle: string;
    charges: {
      status: string;
      paidAt: Date | null;
      periodStart: Date;
      amountCents: number;
      lines: { code: string; amountCents: number }[];
    }[];
  }[];
  /** Resgates do cupom deste convênio, para achar as linhas de desconto. */
  couponRedemptionIds: ReadonlySet<string>;
}

export interface AgreementNumbers {
  signups: number;
  checkoutJoins: number;
  onTrial: number;
  paying: number;
  converted: number;
  canceled: number;
  mrrCents: number;
  discountCents: number;
}

export const emptyNumbers = (): AgreementNumbers => ({
  signups: 0,
  checkoutJoins: 0,
  onTrial: 0,
  paying: 0,
  converted: 0,
  canceled: 0,
  mrrCents: 0,
  discountCents: 0,
});

/** Convertidas sobre adesões; `null` sem adesões (não 0). PURA. */
export function conversionRate(n: AgreementNumbers): number | null {
  const joins = n.signups + n.checkoutJoins;
  return joins > 0 ? n.converted / joins : null;
}

/** Soma uma adesão aos números. PURA (muda só `n`). */
export function addMember(
  n: AgreementNumbers,
  member: MemberFact,
  now: Date,
): void {
  if (member.source === "trial") n.signups += 1;
  else n.checkoutJoins += 1;

  let everPaid = false;
  let paying = false;
  let open = false;
  for (const sub of member.subscriptions) {
    const paid = sub.charges.filter((c) => c.paidAt !== null);
    if (paid.length > 0) everPaid = true;
    if (!OVER.has(sub.status)) open = true;
    const settled = paid.filter((c) => SETTLED.has(c.status));
    for (const line of settled.flatMap((c) => c.lines)) {
      if (
        line.code.startsWith(DISCOUNT_LINE_PREFIX) &&
        member.couponRedemptionIds.has(
          line.code.slice(DISCOUNT_LINE_PREFIX.length),
        )
      ) {
        n.discountCents += Math.abs(line.amountCents);
      }
    }
    if (settled.length === 0) continue;
    if (!(REVENUE_STATUSES as ReadonlySet<string>).has(sub.status)) continue;
    paying = true;
    const last = settled.reduce((a, b) =>
      b.periodStart > a.periodStart ? b : a,
    );
    const credit = last.lines
      .filter((l) => l.code.startsWith(CREDIT_LINE_PREFIX))
      .reduce((sum, l) => sum + Math.abs(l.amountCents), 0);
    n.mrrCents += Math.round(
      (last.amountCents + credit) / cycleMonths(sub.billingCycle),
    );
  }
  if (everPaid) n.converted += 1;
  if (paying) n.paying += 1;
  if (everPaid && !open) n.canceled += 1;
  if (!everPaid && member.trialEndsAt && member.trialEndsAt > now) {
    n.onTrial += 1;
  }
}

export interface AgreementResultRow extends AgreementNumbers {
  id: string;
  code: string;
  partnerName: string;
  category: AgreementCategory | null;
  displayStatus: AgreementDisplayStatus;
  conversion: number | null;
}

export interface AgreementResultsDTO {
  /** `null` = todo o período. */
  days: number | null;
  /** Agora, sem filtro. */
  active: number;
  negotiating: number;
  totals: AgreementNumbers & { conversion: number | null };
  /** Do melhor para o pior: pagantes, receita, conversão. */
  rows: AgreementResultRow[];
  /** Passou do teto de leitura: os números estão incompletos. */
  truncated: boolean;
}

function linesOf(raw: unknown): { code: string; amountCents: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((l: { code?: unknown; amountCents?: unknown } | null) =>
    typeof l?.code === "string" && typeof l.amountCents === "number"
      ? [{ code: l.code, amountCents: l.amountCents }]
      : [],
  );
}

export async function agreementResults(
  db: PrismaClient,
  query: Omit<AgreementResultsQuery, "formato">,
  now: Date = new Date(),
): Promise<AgreementResultsDTO> {
  const days = query.dias ? Number(query.dias) : null;
  const agreements = await db.saasPartnerAgreement.findMany({
    where: { product: { key: PRODUCT_KEY } },
    select: {
      id: true,
      code: true,
      partnerName: true,
      category: true,
      couponId: true,
      status: true,
      validUntil: true,
    },
  });
  const shown = agreements
    .map((a) => ({ ...a, displayStatus: displayStatus(a, now) }))
    .filter(
      (a) =>
        (!query.convenio || a.id === query.convenio) &&
        (!query.categoria || a.category === query.categoria) &&
        (!query.situacao || a.displayStatus === query.situacao),
    );

  const found = await db.saasPartnerAgreementRedemption.findMany({
    where: {
      agreementId: { in: shown.map((a) => a.id) },
      status: { not: "rejected" },
      ...(days
        ? { createdAt: { gte: new Date(now.getTime() - days * DAY_MS) } }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: READ_LIMIT + 1,
    select: {
      agreementId: true,
      organizationId: true,
      userId: true,
      source: true,
    },
  });
  const truncated = found.length > READ_LIMIT;
  const joins = found.slice(0, READ_LIMIT);
  const internal = new Set(
    (
      await db.user.findMany({
        where: { id: { in: joins.map((j) => j.userId) }, role: "admin" },
        select: { id: true },
      })
    ).map((u) => u.id),
  );
  const members = joins.filter((j) => !internal.has(j.userId));
  const organizationId = { in: members.map((m) => m.organizationId) };
  const product = { key: PRODUCT_KEY };
  const [grants, subscriptions, coupons] = await Promise.all([
    db.saasPromotionGrant.findMany({
      where: { organizationId, product },
      select: { organizationId: true, endsAt: true },
    }),
    db.saasSubscription.findMany({
      where: { organizationId, product },
      select: {
        organizationId: true,
        status: true,
        billingCycle: true,
        charges: {
          where: { paidAt: { not: null } },
          select: {
            status: true,
            paidAt: true,
            periodStart: true,
            amountCents: true,
            lines: true,
          },
        },
      },
    }),
    db.saasCouponRedemption.findMany({
      where: { organizationId, productKey: PRODUCT_KEY },
      select: { id: true, organizationId: true, couponId: true },
    }),
  ]);
  const trialEnd = new Map(grants.map((g) => [g.organizationId, g.endsAt]));
  const subsByOrg = Map.groupBy(subscriptions, (s) => s.organizationId);
  const couponsByOrg = Map.groupBy(coupons, (c) => c.organizationId);

  const totals = emptyNumbers();
  const numbers = new Map(shown.map((a) => [a.id, emptyNumbers()]));
  const couponOf = new Map(shown.map((a) => [a.id, a.couponId]));
  for (const m of members) {
    const fact: MemberFact = {
      source: m.source,
      trialEndsAt: trialEnd.get(m.organizationId) ?? null,
      subscriptions: (subsByOrg.get(m.organizationId) ?? []).map((s) => ({
        status: s.status,
        billingCycle: s.billingCycle,
        charges: s.charges.map((c) => ({ ...c, lines: linesOf(c.lines) })),
      })),
      couponRedemptionIds: new Set(
        (couponsByOrg.get(m.organizationId) ?? [])
          .filter((c) => c.couponId === couponOf.get(m.agreementId))
          .map((c) => c.id),
      ),
    };
    addMember(numbers.get(m.agreementId)!, fact, now);
    addMember(totals, fact, now);
  }

  const rows = shown
    .map((a): AgreementResultRow => {
      const n = numbers.get(a.id)!;
      return {
        id: a.id,
        code: a.code,
        partnerName: a.partnerName,
        category: a.category as AgreementCategory | null,
        displayStatus: a.displayStatus,
        ...n,
        conversion: conversionRate(n),
      };
    })
    .sort(
      (a, b) =>
        b.paying - a.paying ||
        b.mrrCents - a.mrrCents ||
        (b.conversion ?? 0) - (a.conversion ?? 0) ||
        a.partnerName.localeCompare(b.partnerName, "pt-BR"),
    );
  const statuses = agreements.map((a) => displayStatus(a, now));
  return {
    days,
    active: statuses.filter((s) => s === "ACTIVE").length,
    negotiating: statuses.filter((s) => s === "NEGOTIATION").length,
    totals: { ...totals, conversion: conversionRate(totals) },
    rows,
    truncated,
  };
}

/** Totais por convênio, sem dado de cliente nem contato do parceiro. PURA. */
export function resultsTable(result: AgreementResultsDTO): Table {
  const percent = (r: number | null) =>
    r === null ? "" : Math.round(r * 1000) / 10;
  return [
    [
      "Convênio",
      "Código",
      "Categoria",
      "Situação",
      "Cadastros pelo teste",
      "Adesões ao assinar",
      "Em teste grátis",
      "Já pagaram",
      "Pagantes hoje",
      "Conversão (%)",
      "Cancelamentos",
      "Receita recorrente mensal (R$)",
      "Descontos concedidos (R$)",
    ],
    ...result.rows.map((r) => [
      safeCell(r.partnerName),
      safeCell(r.code),
      r.category ? CATEGORY_LABEL[r.category] : "",
      STATUS_LABEL[r.displayStatus],
      r.signups,
      r.checkoutJoins,
      r.onTrial,
      r.converted,
      r.paying,
      percent(r.conversion),
      r.canceled,
      r.mrrCents / 100,
      r.discountCents / 100,
    ]),
  ];
}
