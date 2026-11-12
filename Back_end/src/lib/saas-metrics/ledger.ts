/**
 * Livro financeiro REAL do SaaS (Feature-022.9): dinheiro que passou pelo
 * provedor (Mercado Pago), separado do MRR simulado de `compute.ts` e do
 * financeiro da agência. Só lê tabelas `Saas*`; nunca toca `Invoice`/`Payment`.
 *
 * Definições (janela de 30 dias, instante UTC):
 * - recebido: cobranças com pagamento aprovado no provedor que passaram a
 *   `paid` na janela (inclui as depois estornadas: o dinheiro entrou);
 * - estornado: soma dos pedidos de estorno CONFIRMADOS cuja execução caiu na janela;
 * - líquido: recebido − estornado;
 * - chargebacks e recusas: tentativas na janela;
 * - estornos fora do sistema: cobranças estornadas no provedor sem pedido
 *   confirmado (precisam de conferência);
 * - pendências: itens de conciliação em aberto.
 * Em modo `sandbox` os números são de TESTE e a tela precisa dizê-lo.
 */

import type { PrismaClient } from "@prisma/client";

import {
  resolveSaasBillingMode,
  type SaasBillingMode,
} from "../saas-billing/mode";
import { MERCADOPAGO_PROVIDER_KEY } from "../saas-billing/provider/mercadopago";

export const LEDGER_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SaasLedgerSummary {
  mode: SaasBillingMode;
  provider: typeof MERCADOPAGO_PROVIDER_KEY;
  windowDays: number;
  collectedCents: number;
  paidCharges: number;
  refundedCents: number;
  netCents: number;
  chargebacks: number;
  rejectedAttempts: number;
  refundsAwaitingAction: number;
  externalRefunds: number;
  openReconciliation: number;
  /** Cobranças mais recentes, sem dado pessoal. */
  recent: {
    chargeId: string;
    organizationName: string;
    amountCents: number;
    status: string;
    paidAt: string | null;
  }[];
}

export async function loadSaasLedger(
  db: PrismaClient,
  now: Date = new Date(),
  mode: SaasBillingMode = resolveSaasBillingMode(),
): Promise<SaasLedgerSummary> {
  const since = new Date(now.getTime() - LEDGER_WINDOW_DAYS * DAY_MS);
  const viaProvider = {
    attempts: {
      some: {
        provider: MERCADOPAGO_PROVIDER_KEY,
        status: {
          in: [
            "approved",
            "refunded",
            "partially_refunded",
            "charged_back",
          ] as (
            | "approved"
            | "refunded"
            | "partially_refunded"
            | "charged_back"
          )[],
        },
      },
    },
  };

  const [
    collected,
    refunded,
    chargebacks,
    rejected,
    awaiting,
    refundedCharges,
    reconciliation,
    recent,
  ] = await Promise.all([
    db.saasCharge.aggregate({
      where: { ...viaProvider, paidAt: { gte: since, lte: now } },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
    db.saasRefundRequest.aggregate({
      where: { status: "confirmed", executedAt: { gte: since, lte: now } },
      _sum: { confirmedCents: true },
    }),
    db.saasPaymentAttempt.count({
      where: {
        provider: MERCADOPAGO_PROVIDER_KEY,
        status: "charged_back",
        updatedAt: { gte: since, lte: now },
      },
    }),
    db.saasPaymentAttempt.count({
      where: {
        provider: MERCADOPAGO_PROVIDER_KEY,
        status: "rejected",
        updatedAt: { gte: since, lte: now },
      },
    }),
    db.saasRefundRequest.count({
      where: {
        status: { in: ["requested", "approved", "executing", "failed"] },
      },
    }),
    db.saasCharge.findMany({
      where: {
        ...viaProvider,
        status: { in: ["refunded", "partially_refunded"] },
      },
      select: { id: true },
      take: 500,
    }),
    db.saasReconciliationItem.count({ where: { status: "open" } }),
    db.saasCharge.findMany({
      where: viaProvider,
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: {
        id: true,
        amountCents: true,
        status: true,
        paidAt: true,
        subscription: {
          select: { organization: { select: { name: true } } },
        },
      },
    }),
  ]);

  const confirmedFor = await db.saasRefundRequest.findMany({
    where: {
      status: "confirmed",
      chargeId: { in: refundedCharges.map((c) => c.id) },
    },
    select: { chargeId: true },
  });
  const covered = new Set(confirmedFor.map((r) => r.chargeId));

  const collectedCents = collected._sum.amountCents ?? 0;
  const refundedCents = refunded._sum.confirmedCents ?? 0;
  return {
    mode,
    provider: MERCADOPAGO_PROVIDER_KEY,
    windowDays: LEDGER_WINDOW_DAYS,
    collectedCents,
    paidCharges: collected._count._all,
    refundedCents,
    netCents: collectedCents - refundedCents,
    chargebacks,
    rejectedAttempts: rejected,
    refundsAwaitingAction: awaiting,
    externalRefunds: refundedCharges.filter((c) => !covered.has(c.id)).length,
    openReconciliation: reconciliation,
    recent: recent.map((row) => ({
      chargeId: row.id,
      organizationName: row.subscription.organization.name,
      amountCents: row.amountCents,
      status: row.status,
      paidAt: row.paidAt?.toISOString() ?? null,
    })),
  };
}
