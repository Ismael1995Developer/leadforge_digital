/**
 * Ciclo de vida do cliente SaaS (PR 4A) — aplica o estado derivado.
 *
 * Quem entra: o negócio do cliente no pipeline "Aquisição Digital" (achado
 * pela etapa `teste_7_dias`, nunca pelo nome), nos espaços com cobrança
 * sincronizada. Clientes da agência e da Ultratech ficam de fora e seguem só
 * com a regra de bloqueio de 15 dias de lib/cobranca.
 *
 * Como aplica (`reconcileDealLifecycle`), sempre sob o lock do Deal
 * (`acquireStageTransitionLock`, o mesmo do CRM):
 *  1. relê teste, faturas, cliente e contratos;
 *  2. calcula o estado (`computeCustomerLifecycleState`, puro);
 *  3. fim do teste sem cobrança → gera a 1ª fatura pelo Financeiro;
 *  4. se o estado mudou: move o Deal, liga `billingBlocked` ao suspender,
 *     grava `lifecycle.state_changed` e ENFILEIRA o e-mail da transição
 *     (EmailDeliveryQueue, chave única) — tudo na MESMA transação: não existe
 *     estado aplicado sem o seu aviso na fila;
 *  5. depois do commit: desbloqueio (regra existente, mesmo "hoje" da
 *     operação) e a tentativa de envio imediato — se o processo cair antes,
 *     a varredura da fila (`email-horario-comercial`) envia.
 *
 * Idempotente: duas execuções simultâneas disputam o mesmo lock; a segunda
 * relê o estado já aplicado e não faz nada. O pagamento chega por
 * `afterInvoiceSettled` e recalcula na hora — se um job de suspensão rodou no
 * mesmo instante, o recálculo (que espera o lock) corrige logo em seguida, e
 * o e-mail velho é cancelado pela revalidação da etapa na fila.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { CONTATO_VENDAS } from "@backend/lib/site";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  logCommercialEvent,
  recordCommercialEventTx,
} from "@backend/lib/comercial/eventos";
import { createInvoice } from "@backend/lib/financeiro/repository";
import {
  BILLING_SPACES,
  buildChargeLink,
  ensureInvoiceShareToken,
} from "@backend/lib/cobranca/repository";
import { reevaluateClientBillingBlock } from "@backend/lib/clientes/blocking";
import { boltenProjectActionsEnabled } from "@backend/lib/bolten-acoes/flag";
import { legacyQueueModeOf } from "@backend/lib/provedores/legacy-queue";
import { BOLTEN_PROVIDER_DEFINITION } from "@backend/lib/provedores/registry";
import {
  cancelProviderOperationsOutsideLifecycle,
  syncProviderOperationsForClient,
} from "@backend/lib/provedores/sync";
import { lifecycleRecurrenceEnabled } from "./recorrencia-flag";
import { syncLifecycleRecurrence } from "./recorrencia-repository";
import {
  cancelLifecycleSeriesForClient,
  cancelOpenGatewayPaymentsForSeries,
} from "./recorrencia-cancelamento";
import {
  BOLTEN_ACTION_MESSAGE,
  cancelBoltenActionsOutsideLifecycle,
  syncBoltenAction,
} from "@backend/lib/bolten-acoes/repository";
import {
  enqueueAutomaticEmailTx,
  flushQueuedAutomaticEmail,
} from "@backend/lib/email/automatic-delivery";
import { resolveClientPrimaryEmail } from "@backend/lib/email/functional-recipients";
import type { EmailEventKey } from "@backend/lib/email/events";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { getSpace, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import {
  dateKeyInTimeZone,
  startOfOperationDayUtc,
} from "@backend/lib/shared/dates";
import {
  addDaysToDateKey,
  computeCustomerLifecycleState,
  isLifecycleManagedSlug,
  lifecycleStateFromStageSlug,
} from "./status";
import { lifecycleEmail, whatsappLink } from "./emails";
import {
  endSelfServiceEntitlements,
  ensureSelfServiceActivation,
} from "./activation";
import {
  CUSTOMER_LIFECYCLE_STATES,
  DEFAULT_LIFECYCLE_TIMEZONE,
  LIFECYCLE_POLICY,
  LIFECYCLE_STAGE_SLUG,
  LIFECYCLE_STATE_LABELS,
  type BoltenManualAction,
  type CustomerLifecycleState,
} from "./types";

const TENANT_ID = "leadforge";
/** Tenant em que o ciclo de vida roda (single-tenant nesta fase). */
export const LIFECYCLE_TENANT_ID = TENANT_ID;
const DAY_MS = 86_400_000;

/** Estados cujo e-mail cobra uma fatura (valor, vencimento e link). */
const PAYMENT_STATES = new Set<CustomerLifecycleState>([
  "AWAITING_PAYMENT",
  "GRACE_PERIOD",
  "READ_ONLY",
  "SUSPENDED",
]);

export const LIFECYCLE_EMAIL_EVENT: Record<
  CustomerLifecycleState,
  EmailEventKey
> = {
  TRIAL: "lifecycle.trial_started",
  AWAITING_PAYMENT: "lifecycle.awaiting_payment",
  ACTIVE: "lifecycle.active",
  GRACE_PERIOD: "lifecycle.grace_period",
  READ_ONLY: "lifecycle.read_only",
  SUSPENDED: "lifecycle.suspended",
  CANCELLED: "lifecycle.cancelled",
};

interface LifecycleStageRef {
  id: string;
  slug: string;
  category: Prisma.PipelineStageGetPayload<{
    select: { category: true };
  }>["category"];
}

export interface LifecyclePipeline {
  pipelineId: string;
  stageBySlug: Map<string, LifecycleStageRef>;
}

export interface LifecycleContext {
  tenantId: string;
  space: SpaceId;
  now: Date;
  timeZone: string;
  pipeline: LifecyclePipeline;
}

/** Pipeline do ciclo no espaço, com as 7 etapas de estado; `null` se faltar alguma. */
export async function resolveLifecyclePipeline(
  space: string,
): Promise<LifecyclePipeline | null> {
  const trialStage = await findUniqueActiveStageBySlug(
    TENANT_ID,
    space,
    LIFECYCLE_STAGE_SLUG.TRIAL,
  );
  if (!trialStage) return null;
  const stages = await prisma.pipelineStage.findMany({
    where: { pipelineId: trialStage.pipelineId, active: true },
    select: { id: true, slug: true, category: true },
  });
  const stageBySlug = new Map(stages.map((stage) => [stage.slug, stage]));
  const complete = CUSTOMER_LIFECYCLE_STATES.every((state) =>
    stageBySlug.has(LIFECYCLE_STAGE_SLUG[state]),
  );
  return complete ? { pipelineId: trialStage.pipelineId, stageBySlug } : null;
}

export async function operationTimeZone(): Promise<string> {
  try {
    return (await getBusinessHours()).timezone || DEFAULT_LIFECYCLE_TIMEZONE;
  } catch {
    return DEFAULT_LIFECYCLE_TIMEZONE;
  }
}

function brDateFromKey(key: string): string {
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

function brDateUtc(date: Date): string {
  return brDateFromKey(date.toISOString().slice(0, 10));
}

interface TransitionPlan {
  dealId: string;
  clientId: string;
  from: CustomerLifecycleState | null;
  to: CustomerLifecycleState;
  /** E-mail já enfileirado na transação (null quando o estado não avisa). */
  queued: { queueId: string; sendNow: boolean } | null;
  unblock: boolean;
}

export interface ReconcileResult {
  dealId: string;
  from: CustomerLifecycleState | null;
  to: CustomerLifecycleState | null;
  transitioned: boolean;
  chargeInvoiceId: string | null;
  email: "sent" | "queued" | "skipped" | "failed" | "none";
}

function nextActionFor(
  state: CustomerLifecycleState,
  extra: {
    dueKey: string | null;
    chargeMissing: "stale" | "no_price" | null;
    boltenLinked: boolean;
    trialEndsAt: Date | null;
  },
): { nextAction: string | null; nextActionAt: Date | null } {
  switch (state) {
    case "TRIAL":
      return {
        nextAction: extra.trialEndsAt
          ? `Acompanhar o teste até ${brDateUtc(extra.trialEndsAt)}`
          : "Acompanhar o teste",
        nextActionAt: extra.trialEndsAt,
      };
    case "AWAITING_PAYMENT":
      if (extra.chargeMissing === "stale") {
        return {
          nextAction:
            "Teste encerrado antes do ciclo automático: combinar a cobrança com o cliente",
          nextActionAt: null,
        };
      }
      if (extra.chargeMissing === "no_price") {
        return {
          nextAction:
            "Negócio sem valor: definir o valor e emitir a cobrança do fim do teste",
          nextActionAt: null,
        };
      }
      return {
        nextAction: extra.dueKey
          ? `Confirmar o pagamento da 1ª mensalidade (vence ${brDateFromKey(extra.dueKey)})`
          : "Confirmar o pagamento da 1ª mensalidade",
        nextActionAt: extra.dueKey
          ? new Date(`${extra.dueKey}T12:00:00Z`)
          : null,
      };
    case "ACTIVE":
      return {
        nextAction: "Cliente ativo: acompanhar o uso",
        nextActionAt: null,
      };
    case "GRACE_PERIOD":
      return {
        nextAction: "Cobrar a mensalidade em atraso",
        nextActionAt: null,
      };
    case "READ_ONLY":
      return {
        nextAction:
          "Limitar o acesso do cliente na plataforma (ação manual) e cobrar",
        nextActionAt: null,
      };
    case "SUSPENDED":
      return {
        nextAction: extra.boltenLinked
          ? "Suspender o acesso: desativar o projeto na Bolten (ação manual)"
          : "Suspender o acesso do cliente na plataforma (ação manual)",
        nextActionAt: null,
      };
    case "CANCELLED":
      return { nextAction: "Assinatura encerrada", nextActionAt: null };
  }
}

function boltenActionFor(
  from: CustomerLifecycleState | null,
  to: CustomerLifecycleState,
): BoltenManualAction | null {
  const off = (s: CustomerLifecycleState | null) =>
    s === "SUSPENDED" || s === "CANCELLED";
  if (off(to) && !off(from)) return "DEACTIVATE_PROJECT";
  if (off(from) && !off(to)) return "REACTIVATE_PROJECT";
  return null;
}

/**
 * Os FATOS do ciclo de UM negócio — teste, faturas, contratos e cadastro do
 * cliente — e o estado que eles exigem agora (`derived`). SOMENTE LEITURA:
 * não move o negócio, não cria fatura, não enfileira e-mail, não bloqueia.
 *
 * É a fonte única de "em que estado o cliente está": o reconcile a chama com o
 * `tx` (sob o lock do Deal) e a prévia das ações Bolten a chama direto, sem
 * efeito colateral. A etapa do negócio no CRM (`applied`) é só a projeção do
 * que a última rodada aplicou — nunca a verdade.
 *
 * `null` = o negócio não é do ciclo neste tenant/espaço/pipeline ou não tem
 * cliente.
 */
export async function loadLifecycleFacts(
  db: typeof prisma | Prisma.TransactionClient,
  ctx: Pick<
    LifecycleContext,
    "tenantId" | "space" | "now" | "timeZone" | "pipeline"
  >,
  dealId: string,
) {
  const { tenantId, space, now } = ctx;
  const found = await db.deal.findFirst({
    where: {
      id: dealId,
      tenantId,
      space,
      deletedAt: null,
      pipelineId: ctx.pipeline.pipelineId,
    },
    select: {
      id: true,
      title: true,
      clientId: true,
      stageId: true,
      stage: true,
      wonAt: true,
      lostAt: true,
      lossReason: true,
      lossReasonId: true,
      trialEndsAt: true,
      estimatedValue: true,
      interest: true,
      sitePackage: { select: { name: true, pricePeriod: true } },
    },
  });
  if (!found?.clientId) return null;
  const deal = { ...found, clientId: found.clientId };

  const client = await db.client.findFirst({
    where: { id: deal.clientId, tenantId, space },
    select: {
      id: true,
      status: true,
      deletedAt: true,
      billingBlocked: true,
    },
  });
  if (!client) return null;

  const [invoices, contracts, currentStage] = await Promise.all([
    db.invoice.findMany({
      where: {
        tenantId,
        space,
        clientId: client.id,
        type: "RECEIVABLE",
        deletedAt: null,
      },
      select: { id: true, status: true, dueDate: true, paidAt: true },
      orderBy: { dueDate: "asc" },
    }),
    db.contract.findMany({
      where: { tenantId, space, clientId: client.id, deletedAt: null },
      select: { status: true },
    }),
    deal.stageId
      ? db.pipelineStage.findFirst({
          where: { id: deal.stageId },
          select: { slug: true },
        })
      : Promise.resolve(null),
  ]);

  // Perda MANUAL (ação "Marcar como perdido", sempre com motivo) é
  // decisão humana e trava o ciclo; a perda que o próprio ciclo aplica
  // (cliente cancelado) não tem motivo e se desfaz com a causa.
  const manuallyLost =
    deal.stage === "LOST" &&
    Boolean(deal.lossReason || deal.lossReasonId) &&
    deal.lostAt !== null;
  const contractsCancelled =
    contracts.length > 0 &&
    contracts.every(
      (c) => c.status === "CANCELLED" || c.status === "CANCELLED_BY_EXPIRATION",
    );

  const derived = computeCustomerLifecycleState({
    now,
    timeZone: ctx.timeZone,
    trialEndsAt: deal.trialEndsAt,
    clientCancelled: client.status === "CANCELLED" || client.deletedAt !== null,
    contractsCancelled,
    dealLostAt: manuallyLost ? deal.lostAt : null,
    invoices,
  });
  const applied = lifecycleStateFromStageSlug(currentStage?.slug);

  return { deal, client, invoices, derived, applied };
}

export type LifecycleFacts = NonNullable<
  Awaited<ReturnType<typeof loadLifecycleFacts>>
>;

/**
 * Aplica o estado derivado a UM negócio. Nunca confia na etapa atual: ela é
 * só o estado aplicado da última vez; o estado certo sai dos fatos relidos
 * sob o lock.
 */
export async function reconcileDealLifecycle(
  dealId: string,
  ctx: LifecycleContext,
): Promise<ReconcileResult> {
  const { tenantId, space, now } = ctx;
  // Cutover do Bolten (5B.1.3): com `BOLTEN_QUEUE=framework` a fila legada
  // vira histórico — nem a sync dela nem o evento antigo rodam aqui; quem
  // decide é o planner do Provider Framework, depois do commit.
  const boltenLegacyQueue =
    legacyQueueModeOf(BOLTEN_PROVIDER_DEFINITION) !== "framework";
  const boltenActionsOn = boltenLegacyQueue && boltenProjectActionsEnabled();
  let boltenSyncFailure: unknown = null;
  let recurrenceSyncFailure: unknown = null;
  let recurrenceGatewayCleanup: string | null = null;
  const transaction = prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const facts = await loadLifecycleFacts(tx, ctx, dealId);
      if (!facts) return null;
      const { deal, client, invoices, derived, applied } = facts;

      // Fila de ações manuais na Bolten (PR 4B): em TODO reconcile, não só
      // quando o estado muda — cobre vínculo criado depois da suspensão, ação
      // que sumiu e ação que ficou velha. Mesma transação e mesmo lock da
      // transição: em condições normais, estado e fila são gravados juntos.
      // Desligada pela trava de implantação, nada é lido nem gravado (ver
      // bolten-acoes/flag).
      //
      // Isolada por SAVEPOINT: a fila é secundária ao ciclo. Se a sync falhar
      // por erro interno, só o que ELA escreveu volta atrás; pagamento,
      // cobrança, suspensão e e-mail seguem. Nesse caso a garantia deixa de
      // ser imediata e passa a ser EVENTUAL: o erro é registrado (ver o
      // `finally` da transação) e a próxima reconciliação refaz a fila — ela
      // converge a partir dos fatos, não depende de "pegar" a transição. Sem
      // o savepoint, um erro de banco aqui abortaria a transação inteira e
      // travaria o ciclo do cliente.
      const syncBolten = async (
        lifecycleState: CustomerLifecycleState | null,
      ): Promise<void> => {
        if (!boltenActionsOn) return;
        await tx.$executeRaw`SAVEPOINT bolten_action_sync`;
        try {
          await syncBoltenAction(tx, {
            tenantId,
            space,
            clientId: client.id,
            dealId: deal.id,
            lifecycleState,
            now,
          });
          await tx.$executeRaw`RELEASE SAVEPOINT bolten_action_sync`;
        } catch (err) {
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT bolten_action_sync`;
          boltenSyncFailure = err;
        }
      };

      // Recorrência do cliente SaaS (PR 4C.1/4C.2): em TODO reconcile (o cron
      // horário é o relógio) cria a série depois da 1ª cobrança paga e gera
      // só a próxima fatura — desligada pela trava, nada disso é lido nem
      // gravado. O CANCELAMENTO do cliente encerra a série (faturas futuras
      // ainda não vencidas viram CANCELLED) e independe da trava: parar de
      // cobrar quem cancelou nunca pode depender de um interruptor.
      // Mesmo isolamento por SAVEPOINT da fila Bolten: falha aqui não derruba
      // pagamento, suspensão nem e-mail; é registrada (ver o `finally`) e a
      // próxima rodada refaz a partir dos fatos.
      const syncRecurrence = async (
        lifecycleState: CustomerLifecycleState | null,
      ): Promise<void> => {
        const cancelling = lifecycleState === "CANCELLED";
        if (!cancelling && !lifecycleRecurrenceEnabled()) return;
        await tx.$executeRaw`SAVEPOINT lifecycle_recurrence_sync`;
        try {
          if (cancelling) {
            const done = await cancelLifecycleSeriesForClient(tx, {
              tenantId,
              space,
              dealId: deal.id,
              clientId: client.id,
              now,
              todayKey: dateKeyInTimeZone(now, ctx.timeZone),
            });
            // O Pix/boleto aberto é cancelado no gateway DEPOIS do commit
            // (rede fora do lock) e repetido a cada rodada até limpar.
            if (done.hasSeries) recurrenceGatewayCleanup = client.id;
          } else {
            const result = await syncLifecycleRecurrence(tx, {
              tenantId,
              space,
              dealId: deal.id,
              clientId: client.id,
              lifecycleState,
              billingBlocked: client.billingBlocked,
              pricePeriod: deal.sitePackage?.pricePeriod ?? null,
              now,
              timeZone: ctx.timeZone,
            });
            // Série que não anda mais por exclusão fora do fluxo protegido:
            // nunca em silêncio (é logada abaixo; o diagnóstico lista).
            if (result.inconsistent) {
              recurrenceSyncFailure = new Error(
                "Série de recorrência inconsistente: a fatura mais recente já gerou a seguinte, mas ela não existe mais.",
              );
            }
          }
          await tx.$executeRaw`RELEASE SAVEPOINT lifecycle_recurrence_sync`;
        } catch (err) {
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT lifecycle_recurrence_sync`;
          recurrenceSyncFailure = err;
        }
      };

      if (derived === null) {
        await syncBolten(null);
        return {
          derived,
          applied,
          plan: null,
          chargeInvoiceId: null,
          clientId: client.id,
        };
      }

      // ---- Cobrança do fim do teste (1ª mensalidade) ----
      const hasPaid = invoices.some((inv) => inv.status === "PAID");
      const pending = invoices.filter((inv) => inv.status === "PENDING");
      let chargeInvoiceId: string | null = null;
      let chargeMissing: "stale" | "no_price" | null = null;
      let dueKey: string | null = null;
      if (
        derived === "AWAITING_PAYMENT" &&
        deal.trialEndsAt &&
        !hasPaid &&
        pending.length === 0
      ) {
        const alreadyCharged = await tx.commercialFlowEvent.findFirst({
          where: { dealId: deal.id, type: "lifecycle.charge_created" },
          select: { id: true },
        });
        // Teste NOVO, gerenciado pelo ciclo: tem o marco de início gravado
        // junto das boas-vindas (`startCustomerTrial`). Esse sempre gera a 1ª
        // cobrança — mesmo que o agendador volte dias depois do fim do teste.
        const managedTrial = await tx.commercialFlowEvent.findFirst({
          where: { dealId: deal.id, type: "lifecycle.trial_started" },
          select: { id: true },
        });
        const lagDays = (now.getTime() - deal.trialEndsAt.getTime()) / DAY_MS;
        const amount = deal.estimatedValue ? Number(deal.estimatedValue) : 0;
        if (alreadyCharged) {
          // A cobrança desta vez já saiu e foi cancelada pela equipe — não
          // recria sozinho; a equipe decide.
        } else if (
          !managedTrial &&
          lagDays > LIFECYCLE_POLICY.staleTrialMaxLagDays
        ) {
          // Teste LEGADO (anterior ao ciclo, sem o marco) já vencido além da
          // janela: nada de cobrança retroativa — só o CRM reflete o estado.
          chargeMissing = "stale";
        } else if (!(amount > 0)) {
          chargeMissing = "no_price";
        } else {
          // Vence 3 dias depois da EMISSÃO: no fluxo normal ela sai no fim do
          // teste; se atrasou (agendador fora do ar), o cliente ainda tem os
          // 3 dias — a cobrança nunca nasce vencida.
          const fromTrialEnd = addDaysToDateKey(
            dateKeyInTimeZone(deal.trialEndsAt, ctx.timeZone),
            LIFECYCLE_POLICY.firstChargeDueDays,
          );
          const fromToday = addDaysToDateKey(
            dateKeyInTimeZone(now, ctx.timeZone),
            LIFECYCLE_POLICY.firstChargeDueDays,
          );
          dueKey = fromTrialEnd > fromToday ? fromTrialEnd : fromToday;
          const name =
            deal.sitePackage?.name ?? deal.interest ?? CONTATO_VENDAS.nome;
          // Pelo Financeiro (mesmo ponto de entrada de toda cobrança). Fora
          // da transação: se ela falhar depois, a fatura PENDING existente
          // impede uma segunda na próxima execução.
          const invoice = await createInvoice(
            {
              type: "RECEIVABLE",
              description: `${name} — 1ª mensalidade`.slice(0, 200),
              amount,
              dueDate: dueKey,
              clientId: client.id,
              lineType: "RECURRING_FEE",
              notes: `Ciclo de vida: cobrança do fim do teste (negócio ${deal.id}).`,
            },
            undefined,
            space,
            tenantId,
          );
          chargeInvoiceId = invoice.id;
          // O marco acompanha a fatura (gravada fora da transação): se a
          // transação voltar, os dois continuam existindo juntos e a cobrança
          // nunca é recriada por cima.
          await logCommercialEvent({
            tenantId,
            space,
            type: "lifecycle.charge_created",
            message: `Cobrança do fim do teste gerada (vence ${brDateFromKey(dueKey)}).`,
            dealId: deal.id,
            invoiceId: invoice.id,
            metadata: { dueDate: dueKey },
          });
        }
      } else if (derived === "AWAITING_PAYMENT" && pending.length > 0) {
        dueKey = pending[0].dueDate.toISOString().slice(0, 10);
      }

      if (applied === derived) {
        await syncBolten(derived);
        await syncRecurrence(derived);
        return {
          derived,
          applied,
          plan: null,
          chargeInvoiceId,
          clientId: client.id,
        };
      }

      // ---- Transição ----
      const target = ctx.pipeline.stageBySlug.get(
        LIFECYCLE_STAGE_SLUG[derived],
      )!;
      const position = await tx.deal.count({
        where: { stageId: target.id, deletedAt: null },
      });
      const boltenAction = boltenActionFor(applied, derived);
      const boltenLinked = boltenAction
        ? Boolean(
            await tx.clientIntegration.findFirst({
              where: {
                clientId: client.id,
                platform: "BOLTEN",
                deletedAt: null,
              },
              select: { id: true },
            }),
          )
        : false;
      const next = nextActionFor(derived, {
        dueKey,
        chargeMissing,
        boltenLinked,
        trialEndsAt: deal.trialEndsAt,
      });
      const leavesLost = deal.stage === "LOST" && target.category !== "LOST";
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: target.id,
          pipelineId: ctx.pipeline.pipelineId,
          stage: target.category,
          position,
          nextAction: next.nextAction,
          nextActionAt: next.nextActionAt,
          // 1ª ativação conta como venda; voltar de suspenso não é venda nova.
          ...(target.category === "WON" && deal.wonAt === null
            ? { wonAt: now }
            : {}),
          ...(target.category === "LOST" && deal.stage !== "LOST"
            ? { lostAt: now }
            : {}),
          ...(leavesLost ? { lossReason: null, lossReasonId: null } : {}),
        },
      });

      // Bloqueio só ao suspender, decidido sob o lock com os fatos de agora
      // — um pagamento que entrou antes desta releitura já impede.
      if (derived === "SUSPENDED" && !client.billingBlocked) {
        await tx.client.update({
          where: { id: client.id },
          data: { billingBlocked: true, billingBlockedAt: now },
        });
      }

      // E-mail a cobrar: a 1ª cobrança, ou a vencida mais antiga.
      const operationToday = startOfOperationDayUtc(now, ctx.timeZone);
      const overdueInvoiceId =
        pending.find((inv) => inv.dueDate < operationToday)?.id ??
        pending[0]?.id ??
        null;
      const invoiceId = chargeInvoiceId ?? overdueInvoiceId;
      const emailKey = `lifecycle:${deal.id}:${derived}:${now.toISOString()}`;
      const wantsEmail =
        derived !== "TRIAL" &&
        !(derived === "AWAITING_PAYMENT" && (chargeMissing || !invoiceId));

      // O aviso entra na fila NESTA transação: a transição e o seu e-mail
      // existem juntos ou nenhum dos dois — não há janela entre o commit e a
      // fila. Se a preparação falhar, a transição inteira volta e a próxima
      // execução tenta de novo.
      const queued = wantsEmail
        ? await enqueueLifecycleEmailTx(tx, {
            tenantId,
            space,
            dealId: deal.id,
            clientId: client.id,
            state: derived,
            stageId: target.id,
            idempotencyKey: emailKey,
            invoiceId,
            now,
          })
        : null;

      await recordCommercialEventTx(tx, {
        tenantId,
        space,
        type: "lifecycle.state_changed",
        message: `Ciclo de vida: ${applied ? LIFECYCLE_STATE_LABELS[applied] : "fora do ciclo"} → ${LIFECYCLE_STATE_LABELS[derived]}.`,
        dealId: deal.id,
        invoiceId,
        metadata: {
          from: applied,
          to: derived,
          emailKey: queued ? emailKey : null,
          chargeMissing,
          blocked: derived === "SUSPENDED",
        },
      });
      if (boltenActionsOn) {
        // A fila decide (e grava o próprio evento na trilha, um por ação
        // aberta ou cancelada). Depois do `state_changed`, para a linha do
        // tempo do negócio contar na ordem em que aconteceu.
        await syncBolten(derived);
      } else if (boltenLegacyQueue && boltenAction && boltenLinked) {
        // Trava desligada: comportamento anterior ao 4B, só o evento.
        await recordCommercialEventTx(tx, {
          tenantId,
          space,
          type: "lifecycle.bolten_action_required",
          message: BOLTEN_ACTION_MESSAGE[boltenAction],
          dealId: deal.id,
          metadata: { action: boltenAction },
        });
      }
      await syncRecurrence(derived);

      const plan: TransitionPlan = {
        dealId: deal.id,
        clientId: client.id,
        from: applied,
        to: derived,
        queued,
        unblock: derived === "ACTIVE" || applied === "SUSPENDED",
      };
      return {
        derived,
        applied,
        plan,
        chargeInvoiceId,
        clientId: client.id,
      };
    },
    { timeout: 20_000 },
  );
  // Falha da fila NUNCA é engolida: vira log técnico (WARN, persistido em
  // TechnicalLogEvent) com o negócio e o erro já sanitizados pelo logger — sem
  // e-mail, sem id de projeto, sem payload. No `finally` de propósito: registra
  // mesmo que a transação do ciclo venha a falhar depois por outro motivo. Fora
  // da transação, para não segurar o lock enquanto grava o log.
  const outcome = await transaction.finally(async () => {
    if (boltenSyncFailure) {
      await logWarn({
        scope: "ciclo-vida",
        action: "bolten-action-sync",
        error: boltenSyncFailure,
        message:
          "A fila de ações Bolten não foi atualizada nesta rodada; o ciclo de vida seguiu e a próxima reconciliação tenta de novo.",
        tenantId,
        space,
        metadata: { dealId },
      });
    }
    // Mesma regra para a recorrência (4C.1): nunca engolida em silêncio.
    if (recurrenceSyncFailure) {
      await logWarn({
        scope: "ciclo-vida",
        action: "recurrence-sync",
        error: recurrenceSyncFailure,
        message:
          "A recorrência do cliente não foi atualizada nesta rodada; o ciclo de vida seguiu e a próxima reconciliação tenta de novo.",
        tenantId,
        space,
        metadata: { dealId },
      });
    }
  });

  // Pix/boleto aberto das faturas que o ciclo cancelou (4C.2): fora da
  // transação, nunca lança e se repete a cada rodada até limpar o gateway.
  if (recurrenceGatewayCleanup) {
    await cancelOpenGatewayPaymentsForSeries({
      tenantId,
      space,
      clientId: recurrenceGatewayCleanup,
    });
  }
  if (!outcome) {
    return {
      dealId,
      from: null,
      to: null,
      transitioned: false,
      chargeInvoiceId: null,
      email: "none",
    };
  }
  // Ativação comercial da compra self-service (PR 4E.6): fora do lock e da
  // transação, idempotente e reexecutada a cada rodada — uma falha aqui nunca
  // desfaz pagamento/estado e o próximo reconcile repara.
  if (outcome.derived === "ACTIVE" || outcome.derived === "CANCELLED") {
    try {
      if (outcome.derived === "ACTIVE") {
        await ensureSelfServiceActivation({ tenantId, space, dealId });
      } else {
        await endSelfServiceEntitlements({ tenantId, space, dealId });
      }
    } catch (err) {
      await logWarn({
        scope: "ciclo-vida",
        action: "self-service-activation",
        error: err,
        message: `Negócio ${dealId}: a ativação comercial da compra não foi concluída; a próxima reconciliação tenta de novo.`,
        tenantId,
        space,
        metadata: { dealId },
      }).catch(() => undefined);
    }
  }

  // Provider Framework (PR 5A.5): DEPOIS do commit e da ativação comercial,
  // fora do lock do Deal. O provider é efeito colateral do ciclo — o planner
  // relê os fatos e só grava a fila (`ProviderOperation`); não chama rede e
  // NUNCA toca Invoice, Payment, estado do ciclo, recorrência, e-mail nem
  // entitlement. Falha vira log técnico e a próxima rodada refaz. Com
  // `PROVIDER_OPERATIONS_ENABLED` vazia a chamada sai na primeira linha.
  try {
    await syncProviderOperationsForClient({
      tenantId,
      space,
      clientId: outcome.clientId,
      now,
    });
  } catch (err) {
    await logWarn({
      scope: "ciclo-vida",
      action: "provider-operations-sync",
      error: err,
      message: `Negócio ${dealId}: o planner de providers não concluiu; a próxima reconciliação tenta de novo.`,
      tenantId,
      space,
      metadata: { dealId },
    }).catch(() => undefined);
  }

  const { plan } = outcome;
  if (!plan) {
    return {
      dealId,
      from: outcome.applied,
      to: outcome.derived,
      transitioned: false,
      chargeInvoiceId: outcome.chargeInvoiceId,
      email: "none",
    };
  }

  // Desbloqueio pela regra existente: só solta sem fatura vencida — no mesmo
  // "hoje" (fuso da operação) que decidiu o estado.
  if (plan.unblock) {
    try {
      await reevaluateClientBillingBlock(plan.clientId, { now: ctx.now });
    } catch (err) {
      await logWarn({
        scope: "ciclo-vida",
        action: "unblock",
        error: err,
        message: `Negócio ${plan.dealId}: falha ao reavaliar o bloqueio.`,
        space,
        metadata: { dealId: plan.dealId },
      });
    }
  }

  return {
    dealId,
    from: plan.from,
    to: plan.to,
    transitioned: true,
    chargeInvoiceId: outcome.chargeInvoiceId,
    email: await flushLifecycleEmail(plan.queued, ctx.now),
  };
}

/** Só http(s): o link do pacote vai num botão de e-mail. */
function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

interface QueuedLifecycleEmail {
  queueId: string;
  sendNow: boolean;
}

/**
 * Prepara o e-mail do estado e o ENFILEIRA com o `tx` da transição. O envio
 * (SMTP) nunca acontece aqui: fica para depois do commit
 * (`flushLifecycleEmail`) ou, se o processo cair antes, para a varredura da
 * fila. Na hora do envio a fila revalida a etapa do Deal — aviso velho (o
 * cliente já pagou) é cancelado.
 */
async function enqueueLifecycleEmailTx(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    space: SpaceId;
    dealId: string;
    clientId: string;
    state: CustomerLifecycleState;
    stageId: string;
    idempotencyKey: string;
    invoiceId: string | null;
    now: Date;
  },
): Promise<QueuedLifecycleEmail | null> {
  const deal = await tx.deal.findFirst({
    where: { id: input.dealId },
    select: {
      trialStartedAt: true,
      trialEndsAt: true,
      client: { select: { companyName: true } },
      sitePackage: { select: { name: true, destinationUrl: true } },
    },
  });
  if (!deal) return null;

  const recipient = await resolveClientPrimaryEmail({
    tenantId: input.tenantId,
    space: input.space,
    clientId: input.clientId,
    purpose: "FINANCE",
  });
  const to = recipient.email?.trim();
  if (!to) {
    await recordCommercialEventTx(tx, {
      tenantId: input.tenantId,
      space: input.space,
      type: "lifecycle.email_failed",
      message: "E-mail do ciclo de vida não enfileirado: cliente sem e-mail.",
      dealId: input.dealId,
      metadata: { state: input.state, reason: "no_recipient" },
    });
    return null;
  }

  // Só os e-mails de pagamento mostram fatura e link (e só eles criam o
  // token público da cobrança). O token é gravado antes de qualquer escrita
  // desta transação na fatura — nunca disputa a mesma linha.
  const invoice =
    PAYMENT_STATES.has(input.state) && input.invoiceId
      ? await tx.invoice.findFirst({
          where: { id: input.invoiceId, deletedAt: null },
          select: { id: true, amount: true, dueDate: true, status: true },
        })
      : null;
  const paymentUrl =
    invoice && invoice.status === "PENDING"
      ? buildChargeLink(await ensureInvoiceShareToken(invoice.id))
      : null;
  const trialDays =
    deal.trialStartedAt && deal.trialEndsAt
      ? Math.round(
          (deal.trialEndsAt.getTime() - deal.trialStartedAt.getTime()) / DAY_MS,
        )
      : LIFECYCLE_POLICY.defaultTrialDays;
  const spaceLogo = await getSpaceLogo(input.space);

  const rendered = lifecycleEmail({
    state: input.state,
    brandName: getSpace(input.space).name,
    spaceLogoUrl: spaceLogo
      ? `${baseUrl()}/api/marca/${input.space}/logo`
      : null,
    clientName: deal.client?.companyName ?? null,
    productName: deal.sitePackage?.name ?? CONTATO_VENDAS.nome,
    trialDays,
    trialEndsOn: deal.trialEndsAt ? brDateUtc(deal.trialEndsAt) : null,
    amount: invoice ? Number(invoice.amount) : null,
    dueDate: invoice ? brDateUtc(invoice.dueDate) : null,
    paymentUrl,
    whatsappUrl: whatsappLink(
      CONTATO_VENDAS.whatsapp,
      CONTATO_VENDAS.whatsappMensagem,
    ),
    platformUrl: safeHttpUrl(deal.sitePackage?.destinationUrl),
  });

  const queued = await enqueueAutomaticEmailTx(tx, {
    eventKey: LIFECYCLE_EMAIL_EVENT[input.state],
    tenantId: input.tenantId,
    space: input.space,
    idempotencyKey: input.idempotencyKey,
    eventOccurredAt: input.now,
    clientId: input.clientId,
    to,
    subject: rendered.subject,
    html: rendered.html,
    recipientHint: {
      kind: "client_email",
      clientId: input.clientId,
      financePreferred: true,
    },
    // Só sai se o Deal segue na etapa avisada e, quando cobra uma fatura, se
    // ela segue pendente — pagamento confirmado cancela o aviso velho.
    revalidate: {
      kind: "deal_lifecycle_stage",
      dealId: input.dealId,
      stageId: input.stageId,
      ...(invoice ? { invoiceId: invoice.id } : {}),
    },
    // O aviso de fim de teste JÁ é a cobrança desta fatura: ela só vira
    // "cobrada" depois que o SMTP aceitar (mesmo efeito da cobrança genérica).
    // Enquanto ele está na fila, o ciclo de cobrança espera; se ele morrer
    // (FAILED) ou for cancelado sem sair, a fatura segue sem `chargeSentAt` e
    // a cobrança genérica assume na rodada seguinte (lib/cobranca).
    ...(input.state === "AWAITING_PAYMENT" && invoice
      ? {
          sideEffects: [
            {
              kind: "mark_invoice_charge_sent" as const,
              invoiceId: invoice.id,
            },
          ],
        }
      : {}),
    now: input.now,
  });
  return { queueId: queued.queueId, sendNow: queued.sendNow };
}

/** Depois do commit: tenta enviar já; o que não sair fica para a varredura. */
async function flushLifecycleEmail(
  queued: QueuedLifecycleEmail | null,
  now: Date,
): Promise<"sent" | "queued" | "skipped" | "failed"> {
  if (!queued) return "skipped";
  if (!queued.sendNow) return "queued";
  const result = await flushQueuedAutomaticEmail(queued.queueId, now);
  return result === "sent" || result === "queued" || result === "failed"
    ? result
    : "skipped";
}

/**
 * O negócio do ciclo de cada cliente: o mais recente do pipeline que tem
 * teste ou já está numa etapa do ciclo. Um cliente com dois testes recebe um
 * e-mail por transição, não dois.
 */
export interface LifecycleDealRef {
  dealId: string;
  clientId: string;
  /** Etapa atual do negócio — a projeção do estado aplicado na última rodada. */
  stageSlug: string | null;
}

export async function lifecycleDealsByClient(
  space: string,
  pipeline: LifecyclePipeline,
  clientId?: string,
): Promise<LifecycleDealRef[]> {
  const deals = await prisma.deal.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      pipelineId: pipeline.pipelineId,
      deletedAt: null,
      clientId: clientId ?? { not: null },
    },
    select: {
      id: true,
      clientId: true,
      trialStartedAt: true,
      pipelineStage: { select: { slug: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const chosen = new Map<string, LifecycleDealRef>();
  for (const deal of deals) {
    if (!deal.clientId || chosen.has(deal.clientId)) continue;
    if (
      deal.trialStartedAt ||
      isLifecycleManagedSlug(deal.pipelineStage?.slug)
    ) {
      chosen.set(deal.clientId, {
        dealId: deal.id,
        clientId: deal.clientId,
        stageSlug: deal.pipelineStage?.slug ?? null,
      });
    }
  }
  return [...chosen.values()];
}

export interface LifecycleCycleResult {
  space: string;
  skipped: boolean;
  evaluated: number;
  transitioned: number;
  charges: number;
  emails: number;
  errors: number;
}

/** Rodada do job (cron `ciclo-vida`) para um espaço. */
export async function runCustomerLifecycleCycle(
  space: SpaceId,
  options: { now?: Date } = {},
): Promise<LifecycleCycleResult> {
  const result: LifecycleCycleResult = {
    space,
    skipped: true,
    evaluated: 0,
    transitioned: 0,
    charges: 0,
    emails: 0,
    errors: 0,
  };
  const pipeline = await resolveLifecyclePipeline(space);
  if (!pipeline) return result;
  result.skipped = false;

  const ctx: LifecycleContext = {
    tenantId: TENANT_ID,
    space,
    now: options.now ?? new Date(),
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const deals = await lifecycleDealsByClient(space, pipeline);
  for (const { dealId } of deals) {
    result.evaluated++;
    try {
      const r = await reconcileDealLifecycle(dealId, ctx);
      if (r.transitioned) result.transitioned++;
      if (r.chargeInvoiceId) result.charges++;
      if (r.email === "sent" || r.email === "queued") result.emails++;
    } catch (err) {
      // Um negócio com dado ruim não para a rodada dos outros.
      result.errors++;
      await logWarn({
        scope: "ciclo-vida",
        action: "reconcile",
        error: err,
        message: `Negócio ${dealId}: falha ao aplicar o ciclo de vida.`,
        space,
        metadata: { dealId },
      });
    }
  }

  // Ação Bolten pendente de cliente que saiu do ciclo: ninguém mais o
  // reconcilia, então a sync por negócio nunca a cancelaria. Depois do
  // cutover a varredura é a do framework (abaixo).
  if (
    boltenProjectActionsEnabled() &&
    legacyQueueModeOf(BOLTEN_PROVIDER_DEFINITION) !== "framework"
  ) {
    try {
      await cancelBoltenActionsOutsideLifecycle({
        tenantId: TENANT_ID,
        space,
        evaluatedClientIds: deals.map((deal) => deal.clientId),
        cycleStartedAt: ctx.now,
        now: ctx.now,
      });
    } catch (err) {
      result.errors++;
      await logWarn({
        scope: "ciclo-vida",
        action: "bolten-actions-sweep",
        error: err,
        message: "Falha ao cancelar ações Bolten de clientes fora do ciclo.",
        space,
      });
    }
  }
  // Provider Framework (5A.5): pendência de cliente que saiu do ciclo.
  try {
    await cancelProviderOperationsOutsideLifecycle({
      tenantId: TENANT_ID,
      space,
      evaluatedClientIds: deals.map((deal) => deal.clientId),
      cycleStartedAt: ctx.now,
      now: ctx.now,
    });
  } catch (err) {
    result.errors++;
    await logWarn({
      scope: "ciclo-vida",
      action: "provider-operations-sweep",
      error: err,
      message:
        "Falha ao cancelar operações de providers de clientes fora do ciclo.",
      space,
    });
  }
  return result;
}

/**
 * Recalcula o ciclo do cliente logo depois de um pagamento (chamado por
 * `afterInvoiceSettled`). Fora de um espaço com cobrança sincronizada ou sem
 * negócio no ciclo, não faz nada. Lança — quem chama decide engolir.
 */
export async function recomputeCustomerLifecycleForClient(input: {
  tenantId: string;
  space: string;
  clientId: string;
  now?: Date;
}): Promise<ReconcileResult[]> {
  if (input.tenantId !== TENANT_ID || !isSpaceId(input.space)) return [];
  if (!BILLING_SPACES.includes(input.space)) return [];
  const pipeline = await resolveLifecyclePipeline(input.space);
  if (!pipeline) return [];
  const dealIds = await lifecycleDealsByClient(
    input.space,
    pipeline,
    input.clientId,
  );
  if (dealIds.length === 0) return [];
  const ctx: LifecycleContext = {
    tenantId: TENANT_ID,
    space: input.space,
    now: input.now ?? new Date(),
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const results: ReconcileResult[] = [];
  for (const { dealId } of dealIds) {
    results.push(await reconcileDealLifecycle(dealId, ctx));
  }
  return results;
}

/**
 * Início do teste (chamado ao criar o negócio TRIAL do site): registra o
 * marco e enfileira as boas-vindas na MESMA transação. Datas, etapa e próxima
 * ação já foram gravadas na criação do negócio. Nunca lança — o formulário
 * público não pode falhar por causa do e-mail.
 */
export async function startCustomerTrial(
  dealId: string,
  options: { now?: Date } = {},
): Promise<"sent" | "queued" | "skipped" | "failed"> {
  const now = options.now ?? new Date();
  try {
    const queued = await prisma.$transaction(
      async (tx) => {
        const deal = await tx.deal.findFirst({
          where: { id: dealId, tenantId: TENANT_ID, deletedAt: null },
          select: {
            id: true,
            space: true,
            clientId: true,
            stageId: true,
            trialStartedAt: true,
            pipelineStage: { select: { slug: true } },
          },
        });
        if (
          !deal?.clientId ||
          !deal.stageId ||
          !deal.trialStartedAt ||
          !isSpaceId(deal.space) ||
          deal.pipelineStage?.slug !== LIFECYCLE_STAGE_SLUG.TRIAL
        ) {
          return null;
        }
        await acquireStageTransitionLock(tx, TENANT_ID, deal.space, deal.id);
        const already = await tx.commercialFlowEvent.findFirst({
          where: { dealId: deal.id, type: "lifecycle.trial_started" },
          select: { id: true },
        });
        if (already) return null;
        await recordCommercialEventTx(tx, {
          tenantId: TENANT_ID,
          space: deal.space,
          type: "lifecycle.trial_started",
          message: "Teste grátis iniciado.",
          dealId: deal.id,
        });
        return enqueueLifecycleEmailTx(tx, {
          tenantId: TENANT_ID,
          space: deal.space,
          dealId: deal.id,
          clientId: deal.clientId,
          state: "TRIAL",
          stageId: deal.stageId,
          idempotencyKey: `lifecycle:${deal.id}:TRIAL:${deal.trialStartedAt.toISOString()}`,
          invoiceId: null,
          now,
        });
      },
      { timeout: 20_000 },
    );
    return await flushLifecycleEmail(queued, now);
  } catch (err) {
    await logWarn({
      scope: "ciclo-vida",
      action: "trial-start",
      error: err,
      message: `Negócio ${dealId}: falha ao registrar o início do teste.`,
      metadata: { dealId },
    }).catch(() => undefined);
    return "failed";
  }
}
