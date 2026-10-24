/**
 * Visão da recorrência de UM cliente (PR 4C.2) — SOMENTE LEITURA.
 *
 * Os dados vêm da SÉRIE DE INVOICES (e do cadastro do cliente), nunca do Deal
 * nem da etapa do CRM. Serve à ficha do cliente: status da recorrência,
 * periodicidade, valor atual, próxima cobrança, última paga e, quando não há
 * próxima cobrança, o motivo.
 *
 * Com a trava desligada continua mostrando o que já existe; nunca cria série.
 */

import { prisma } from "@backend/lib/prisma";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import {
  dueKey,
  planNextOccurrence,
  type LifecycleRecurrenceCadence,
} from "./recorrencia";
import { lifecycleRecurrenceEnabled } from "./recorrencia-flag";
import { isSeriesEnded } from "./recorrencia-repository";
import { DEFAULT_LIFECYCLE_TIMEZONE } from "./types";

export type ClientRecurrenceStatus = "ACTIVE" | "PAUSED" | "CANCELLED" | "NONE";

/** Por que não há "próxima cobrança" para mostrar. */
export type NoNextChargeReason =
  | "series_ended"
  | "client_cancelled"
  | "paused_overdue"
  | "paused_blocked"
  | "one_time"
  | "not_started"
  | "generation_disabled"
  | "awaiting_window";

export interface ClientRecurrenceView {
  /** A geração automática está ligada neste ambiente? */
  enabled: boolean;
  status: ClientRecurrenceStatus;
  cadence: LifecycleRecurrenceCadence | null;
  /** Valor da cobrança mais recente da série (base da próxima). */
  currentAmount: number | null;
  /** Cobrança pendente mais próxima (já existe como fatura). */
  nextCharge: {
    invoiceId: string;
    dueDate: string;
    amount: number;
    overdue: boolean;
  } | null;
  /** Quando ainda não há fatura: a data e o dia em que ela nasce. */
  nextPlanned: { dueDate: string; opensOn: string; amount: number } | null;
  lastPaid: {
    invoiceId: string;
    dueDate: string;
    paidAt: string | null;
    amount: number;
  } | null;
  /** Preenchido quando não há próxima cobrança. */
  reason: NoNextChargeReason | null;
  /** Texto pronto para a tela, em português. */
  explanation: string;
}

const EXPLANATIONS: Record<NoNextChargeReason, string> = {
  series_ended:
    "Recorrência encerrada: o cliente foi cancelado e nenhuma cobrança futura será gerada.",
  client_cancelled: "Cliente cancelado: nenhuma cobrança futura será gerada.",
  paused_overdue:
    "Recorrência pausada: há cobrança vencida. Nada novo é gerado até regularizar, e os períodos em que ficou suspenso não são cobrados depois.",
  paused_blocked:
    "Recorrência pausada: o cliente está bloqueado por inadimplência. Nada novo é gerado até regularizar.",
  one_time: "Plano de pagamento único: não há recorrência para este cliente.",
  not_started:
    "A recorrência ainda não foi iniciada: ela nasce depois da 1ª cobrança paga.",
  generation_disabled:
    "A geração automática de cobranças recorrentes ainda não está ativada neste ambiente.",
  awaiting_window: "A próxima cobrança é gerada 7 dias antes do vencimento.",
};

const NONE_VIEW = (enabled: boolean): ClientRecurrenceView => ({
  enabled,
  status: "NONE",
  cadence: null,
  currentAmount: null,
  nextCharge: null,
  nextPlanned: null,
  lastPaid: null,
  reason: null,
  explanation: "",
});

export async function getClientRecurrenceView(
  scope: { tenantId: string; space: string; clientId: string },
  options: { now?: Date; timeZone?: string } = {},
): Promise<ClientRecurrenceView> {
  const now = options.now ?? new Date();
  const todayKey = dateKeyInTimeZone(
    now,
    options.timeZone ?? DEFAULT_LIFECYCLE_TIMEZONE,
  );
  const enabled = lifecycleRecurrenceEnabled();

  const [client, newest] = await Promise.all([
    prisma.client.findFirst({
      where: {
        id: scope.clientId,
        tenantId: scope.tenantId,
        space: scope.space,
      },
      select: { status: true, billingBlocked: true, deletedAt: true },
    }),
    prisma.invoice.findFirst({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: scope.clientId,
        type: "RECEIVABLE",
        recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
        recurringGroupId: { not: null },
        deletedAt: null,
      },
      orderBy: { dueDate: "desc" },
      select: { recurringGroupId: true },
    }),
  ]);
  if (!client) return NONE_VIEW(enabled);

  const clientCancelled =
    client.status === "CANCELLED" || client.deletedAt !== null;

  if (!newest?.recurringGroupId) {
    // Sem série: explica por quê. O plano só entra como EXPLICAÇÃO (nunca
    // como dado da recorrência): pacote de pagamento único não tem série.
    const deal = await prisma.deal.findFirst({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: scope.clientId,
        deletedAt: null,
        sitePackageId: { not: null },
      },
      orderBy: { createdAt: "desc" },
      select: { sitePackage: { select: { pricePeriod: true } } },
    });
    // Cliente fora do produto SaaS (sem negócio de pacote — ex.: agência): não
    // há recorrência a explicar e a ficha não mostra o card.
    if (!deal?.sitePackage) return NONE_VIEW(enabled);
    const reason: NoNextChargeReason = clientCancelled
      ? "client_cancelled"
      : deal?.sitePackage?.pricePeriod === "ONE_TIME"
        ? "one_time"
        : enabled
          ? "not_started"
          : "generation_disabled";
    return {
      ...NONE_VIEW(enabled),
      reason,
      explanation: EXPLANATIONS[reason],
    };
  }

  const rows = await prisma.invoice.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      recurringGroupId: newest.recurringGroupId,
      deletedAt: null,
    },
    orderBy: { dueDate: "asc" },
    select: {
      id: true,
      status: true,
      amount: true,
      dueDate: true,
      paidAt: true,
      recurrenceCadence: true,
    },
  });
  const seed = rows[0];
  const tail = rows[rows.length - 1];
  const cadence: LifecycleRecurrenceCadence | null =
    seed.recurrenceCadence === "YEARLY"
      ? "YEARLY"
      : seed.recurrenceCadence === "MONTHLY"
        ? "MONTHLY"
        : null;

  const ended = await isSeriesEnded(prisma, {
    id: seed.id,
    tenantId: scope.tenantId,
    space: scope.space,
  });
  const pending = rows.filter((r) => r.status === "PENDING");
  const overdue = pending.some((r) => dueKey(r.dueDate) < todayKey);
  const paid = rows.filter((r) => r.status === "PAID");
  const lastPaidRow = paid[paid.length - 1];

  const status: ClientRecurrenceStatus =
    ended || clientCancelled
      ? "CANCELLED"
      : overdue || client.billingBlocked
        ? "PAUSED"
        : "ACTIVE";

  const nextPending = pending[0];
  const nextCharge =
    status === "CANCELLED" || !nextPending
      ? null
      : {
          invoiceId: nextPending.id,
          dueDate: dueKey(nextPending.dueDate),
          amount: Number(nextPending.amount),
          overdue: dueKey(nextPending.dueDate) < todayKey,
        };

  let nextPlanned: ClientRecurrenceView["nextPlanned"] = null;
  if (status === "ACTIVE" && !nextCharge && cadence) {
    const plan = planNextOccurrence({
      anchor: seed.dueDate,
      cadence,
      latestDueDate: tail.dueDate,
      todayKey,
    });
    nextPlanned = {
      dueDate: dueKey(plan.dueDate),
      opensOn: plan.opensOn,
      amount: Number(tail.amount),
    };
  }

  let reason: NoNextChargeReason | null = null;
  // Pausada explica o porquê mesmo com a cobrança vencida à mostra.
  if (!nextCharge || status === "PAUSED") {
    reason = ended
      ? "series_ended"
      : clientCancelled
        ? "client_cancelled"
        : overdue
          ? "paused_overdue"
          : client.billingBlocked
            ? "paused_blocked"
            : !enabled
              ? "generation_disabled"
              : "awaiting_window";
  }

  return {
    enabled,
    status,
    cadence,
    currentAmount: Number(tail.amount),
    nextCharge,
    nextPlanned: enabled || status !== "ACTIVE" ? nextPlanned : null,
    lastPaid: lastPaidRow
      ? {
          invoiceId: lastPaidRow.id,
          dueDate: dueKey(lastPaidRow.dueDate),
          paidAt: lastPaidRow.paidAt?.toISOString() ?? null,
          amount: Number(lastPaidRow.amount),
        }
      : null,
    reason,
    explanation: reason ? EXPLANATIONS[reason] : "",
  };
}
