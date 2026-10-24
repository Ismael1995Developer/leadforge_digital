/**
 * Prévia da recorrência do cliente SaaS (PR 4C.1) — ESTRITAMENTE SOMENTE
 * LEITURA.
 *
 * Responde, antes de `CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED` ser ligada:
 * quantos clientes ACTIVE ganhariam uma série, de qual 1ª fatura paga, com que
 * periodicidade, valor e próximo vencimento — e quantas séries já existem.
 *
 * O estado de cada cliente vem dos FATOS (`loadLifecycleFacts`, a mesma função
 * do reconcile), nunca da etapa do CRM. O plano de datas é o MESMO da geração
 * (`planNextOccurrence`). Aqui só há SELECT: nenhuma série, fatura, evento ou
 * lock é criado, e nada é enviado.
 *
 * Cliente que já pagou antes desta automação entra como elegível; a prévia o
 * marca (`skipsPastPeriods`) porque a 1ª cobrança nasce na primeira data da
 * âncora a partir de hoje — nunca retroativa.
 */

import { prisma } from "@backend/lib/prisma";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import { isSpaceId } from "@backend/lib/spaces/config";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
} from "./repository";
import {
  cadenceForPricePeriod,
  dueKey,
  isInGenerationWindow,
  planNextOccurrence,
  type LifecycleRecurrenceCadence,
} from "./recorrencia";
import { lifecycleRecurrenceEnabled } from "./recorrencia-flag";
import {
  findLifecycleFirstCharge,
  frozenCadence,
  planSeriesNext,
} from "./recorrencia-repository";

export type RecurrencePreviewStatus =
  /** Ganharia série ao ligar a trava. */
  | "WOULD_CREATE"
  /** Já tem série do ciclo de vida. */
  | "HAS_SERIES";

export interface RecurrencePreviewItem {
  clientId: string;
  clientName: string;
  dealId: string;
  status: RecurrencePreviewStatus;
  firstInvoiceId: string;
  /** Quando a 1ª fatura foi paga (ISO). */
  firstPaidAt: string | null;
  cadence: LifecycleRecurrenceCadence;
  /** Âncora da série: vencimento da 1ª fatura paga (YYYY-MM-DD). */
  anchor: string;
  /** Valor da próxima fatura (o da fatura anterior da série). */
  amount: number;
  /** Próximo vencimento de calendário e o efetivo (YYYY-MM-DD). */
  nextNominalDueDate: string;
  nextDueDate: string;
  /** Vencimento deslocado pelo mínimo de dias (só essa fatura). */
  shifted: boolean;
  /** A fatura só é gerada a partir deste dia (YYYY-MM-DD). */
  opensOn: string;
  /** Seria gerada já na próxima rodada do ciclo. */
  generatesNow: boolean;
  /** Períodos da âncora já passaram: não são cobrados retroativamente. */
  skipsPastPeriods: boolean;
  /** Cliente também tem outra série recorrente a receber (motor genérico). */
  hasOtherRecurringReceivable: boolean;
}

export interface RecurrencePreview {
  /** A recorrência automática já está ligada neste ambiente? */
  enabled: boolean;
  evaluatedAt: string;
  /** Clientes com negócio no ciclo de vida, neste espaço. */
  lifecycleClients: number;
  /** Deles, ACTIVE pelos fatos. */
  activeClients: number;
  /** Séries que seriam criadas ao ligar a trava. */
  wouldCreateSeries: number;
  /** Séries do ciclo de vida que já existem. */
  existingSeries: number;
  /** Séries cuja próxima fatura sairia já na próxima rodada. */
  generatesNow: number;
  /** ACTIVE fora da recorrência, por motivo. */
  excluded: {
    oneTime: number;
    noFirstCharge: number;
    firstChargeUnpaid: number;
    otherSeries: number;
    noSitePackage: number;
    billingBlocked: number;
  };
  items: RecurrencePreviewItem[];
}

function emptyPreview(now: Date): RecurrencePreview {
  return {
    enabled: lifecycleRecurrenceEnabled(),
    evaluatedAt: now.toISOString(),
    lifecycleClients: 0,
    activeClients: 0,
    wouldCreateSeries: 0,
    existingSeries: 0,
    generatesNow: 0,
    excluded: {
      oneTime: 0,
      noFirstCharge: 0,
      firstChargeUnpaid: 0,
      otherSeries: 0,
      noSitePackage: 0,
      billingBlocked: 0,
    },
    items: [],
  };
}

export async function previewLifecycleRecurrence(
  scope: { tenantId: string; space: string },
  options: { now?: Date } = {},
): Promise<RecurrencePreview> {
  const now = options.now ?? new Date();
  const preview = emptyPreview(now);
  // O ciclo de vida só roda neste tenant e nos espaços com cobrança
  // sincronizada: fora disso não há série nem fatura.
  if (scope.tenantId !== LIFECYCLE_TENANT_ID) return preview;
  if (!isSpaceId(scope.space) || !BILLING_SPACES.includes(scope.space)) {
    return preview;
  }
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return preview;

  const timeZone = await operationTimeZone();
  const ctx = {
    tenantId: scope.tenantId,
    space: scope.space,
    now,
    timeZone,
    pipeline,
  };
  const todayKey = dateKeyInTimeZone(now, timeZone);
  const deals = await lifecycleDealsByClient(scope.space, pipeline);
  preview.lifecycleClients = deals.length;

  const raw: Omit<RecurrencePreviewItem, "clientName">[] = [];
  for (const deal of deals) {
    const facts = await loadLifecycleFacts(prisma, ctx, deal.dealId);
    if (!facts || facts.derived !== "ACTIVE") continue;
    preview.activeClients += 1;
    if (facts.client.billingBlocked) {
      preview.excluded.billingBlocked += 1;
      continue;
    }

    const first = await findLifecycleFirstCharge(prisma, {
      tenantId: scope.tenantId,
      space: scope.space,
      dealId: deal.dealId,
      clientId: deal.clientId,
    });
    if (!first) {
      preview.excluded.noFirstCharge += 1;
      continue;
    }

    let status: RecurrencePreviewStatus;
    let cadence: LifecycleRecurrenceCadence;
    let nextNominal: Date;
    let next: Date;
    let shifted: boolean;
    let opensOn: string;
    let amount = Number(first.amount);
    let index: number;
    if (first.recurringGroupId) {
      const frozen = frozenCadence(first);
      if (first.recurrenceManagedBy !== "CUSTOMER_LIFECYCLE" || !frozen) {
        preview.excluded.otherSeries += 1;
        continue;
      }
      const planned = await planSeriesNext(prisma, first, todayKey);
      if (planned.kind !== "ready") {
        // Já tem fatura em aberto na série: nada a gerar agora.
        preview.existingSeries += 1;
        continue;
      }
      status = "HAS_SERIES";
      cadence = frozen;
      nextNominal = planned.plan.nominalDueDate;
      next = planned.plan.dueDate;
      shifted = planned.plan.shifted;
      opensOn = planned.plan.opensOn;
      index = planned.plan.index;
      const tail = await prisma.invoice.findFirst({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          recurringGroupId: first.recurringGroupId,
          deletedAt: null,
        },
        orderBy: { dueDate: "desc" },
        select: { amount: true },
      });
      if (tail) amount = Number(tail.amount);
      preview.existingSeries += 1;
    } else {
      if (first.status !== "PAID") {
        preview.excluded.firstChargeUnpaid += 1;
        continue;
      }
      if (!facts.deal.sitePackage) {
        preview.excluded.noSitePackage += 1;
        continue;
      }
      const planCadence = cadenceForPricePeriod(
        facts.deal.sitePackage.pricePeriod,
      );
      if (!planCadence) {
        preview.excluded.oneTime += 1;
        continue;
      }
      status = "WOULD_CREATE";
      cadence = planCadence;
      const plan = planNextOccurrence({
        anchor: first.dueDate,
        cadence,
        latestDueDate: first.dueDate,
        todayKey,
      });
      nextNominal = plan.nominalDueDate;
      next = plan.dueDate;
      shifted = plan.shifted;
      opensOn = plan.opensOn;
      index = plan.index;
      preview.wouldCreateSeries += 1;
    }

    const generatesNow = isInGenerationWindow({ opensOn }, todayKey);
    if (generatesNow) preview.generatesNow += 1;

    // Outra cobrança recorrente a receber do mesmo cliente (agência): ligar a
    // trava poderia cobrá-lo em dobro — a prévia avisa, a decisão é humana.
    const otherRecurring = await prisma.invoice.count({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: deal.clientId,
        type: "RECEIVABLE",
        recurring: true,
        recurrenceManagedBy: null,
        deletedAt: null,
        status: { not: "CANCELLED" },
        OR: [{ status: "PENDING" }, { recurringSpawned: false }],
      },
    });

    raw.push({
      clientId: deal.clientId,
      dealId: deal.dealId,
      status,
      firstInvoiceId: first.id,
      firstPaidAt: first.paidAt?.toISOString() ?? null,
      cadence,
      anchor: dueKey(first.dueDate),
      amount,
      nextNominalDueDate: dueKey(nextNominal),
      nextDueDate: dueKey(next),
      shifted,
      opensOn,
      generatesNow,
      skipsPastPeriods: index > 1,
      hasOtherRecurringReceivable: otherRecurring > 0,
    });
  }
  if (raw.length === 0) return preview;

  const clients = await prisma.client.findMany({
    where: {
      id: { in: raw.map((item) => item.clientId) },
      tenantId: scope.tenantId,
      space: scope.space,
    },
    select: { id: true, companyName: true },
  });
  const names = new Map(clients.map((c) => [c.id, c.companyName]));
  preview.items = raw
    .map((item) => ({
      ...item,
      clientName: names.get(item.clientId) ?? "Cliente",
    }))
    .sort((a, b) => a.clientName.localeCompare(b.clientName, "pt-BR"));
  return preview;
}
