/**
 * NestJS das rotinas cron (Fase 9).
 *
 * Controllers finos sobre as 26 rotinas já existentes em `@backend/lib/...`.
 * Prefixo `/api/cron` só no Nest (Fase 11 — reserva Next removida).
 *
 * Todas públicas — quem chama é o agendador (N8N), não um usuário logado.
 * Guard: segredo compartilhado (`x-cron-secret` = CRON_SECRET) verificado
 * pelo helper `requireCronSecret` antes de qualquer lógica de negócio.
 */

import { Controller, Headers, HttpCode, Post, Query } from "@nestjs/common";
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { BILLING_SPACES, runBillingCycle } from "@backend/lib/cobranca";
import { closePreviousCompetence } from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { sweepAbandonedCheckouts } from "@backend/lib/checkout/abandonment";
import {
  runCustomerLifecycleCycle,
  type LifecycleCycleResult,
} from "@backend/lib/ciclo-vida/repository";
import { runExpirationSweep } from "@backend/lib/comercial/expiracao";
import {
  reconcileAcceptedProposals,
  reconcilePaidInitialCharges,
  reconcileMissingKickoffTasks,
  listActiveTenantIds,
} from "@backend/lib/comercial/reconciliacao";
import {
  listContractsDueForRenewal,
  renewContract,
} from "@backend/lib/contratos/repository";
import { runDealIdleSweep } from "@backend/lib/crm/idle-sweep";
import { materializeSupportRequests } from "@backend/lib/saas-support/materialize";
import {
  processMonitoringOutbox,
  sweepMonitoringSla,
} from "@backend/lib/saas-legispro-bridge/monitoring/repository";
import { prisma } from "@backend/lib/prisma";
import { processConversions } from "@backend/lib/saas-referral/repository";
import { runRecovery } from "@backend/lib/saas-recovery/repository";
import { processLoyalty } from "@backend/lib/saas-loyalty/rewards";
import { anonymizeClosedWaitlists } from "@backend/lib/saas-waitlist/admin";
import { purgeExpiredTrialClaims } from "@backend/lib/saas-signup/trial-claim-store";
import { purgeSocialTickets } from "@backend/lib/auth/social/ticket";
import { materializeBroadcasts } from "@backend/lib/saas-client-notifications/broadcast";
import { alertHighRisk } from "@backend/lib/saas-risk/repository";
import { syncAllOrganizationDeals } from "@backend/lib/saas-crm/sync";
import { syncAllLegisproOrganizations } from "@backend/lib/saas-legispro-bridge/sync";
import { reconcilePendingPayments } from "@backend/lib/pagamentos/reconciliacao";
import { generatePartnerPayouts } from "@backend/lib/vinculos/repository";
import { SPACE_IDS, getSpace } from "@backend/lib/spaces/config";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
import { runEmailBusinessHoursSweep } from "@backend/lib/email/business-hours-sweep";
import { generateMonthlyDrafts } from "@backend/lib/faturamento-horas/repository";
import { generateRecurringInvoices } from "@backend/lib/financeiro/repository";
import { sendEditorialReminders } from "@backend/lib/calendario-editorial/reminders";
import { closePendingGoalMonths } from "@backend/lib/goals/close";
import { isGoalsAvailableIn } from "@backend/lib/goals/catalog";
import { COMPANY_GOAL_SPACE } from "@backend/lib/goals/metrics-meta";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";
import { runEmailEscalationSweep } from "@backend/lib/notificacoes/emailDispatch";
import { runTelegramDispatchSweep } from "@backend/lib/notificacoes/telegramDispatch";
import { dispatchDuePostizJobs } from "@backend/lib/social-publications/postiz-scheduler";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { systemPricingTenantId } from "@backend/lib/precifica/tenant";
import {
  EXECUTOR_BUDGET_MS,
  runProviderExecutor,
  type ExecutorResult,
} from "@backend/lib/provedores/executor";
import { reapStaleScrapeJobs } from "@backend/lib/prospect/scrape/repository";
import { runRetention } from "@backend/lib/retencao/repository";
import { runActivityMonitorSweep } from "@backend/lib/tarefas/activity-monitor";
import { runWeeklyTargetMonitorSweep } from "@backend/lib/jornada/weeklyTargetMonitor";
import { runTimerAutoPauseSweep } from "@backend/lib/tarefas/repository";
import { runOverdueTaskReminderSweep } from "@backend/lib/tarefas/overdue-reminder";
import { runTicketApprovalEscalationSweep } from "@backend/lib/tickets/escalation";
import { runTicketQueueSweep } from "@backend/lib/tickets/queue-sweep";
import {
  GatewayError,
  gwJson,
  isSendPausedError,
} from "@backend/lib/whatsapp/gateway";
import {
  advanceDueInstances,
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
} from "@backend/lib/whatsapp/flows/repository";
import { logError, logWarn } from "@backend/lib/observability/logger";
import type { WaMessage } from "@backend/lib/whatsapp/types";
import { Public } from "../platform/auth.guard";
import {
  isMercadoPagoMode,
  resolveSaasBillingMode,
} from "@backend/lib/saas-billing/mode";
import { runBillingNotices } from "@backend/lib/saas-billing/mail";
import { runSaasBusinessNotices } from "@backend/lib/saas-notifications/events";
import { reconcileAttempts } from "@backend/lib/saas-billing/payments";
import { getSaasBillingProvider } from "@backend/lib/saas-billing/provider/registry";
import { runSubscriptionJob } from "@backend/lib/saas-billing/repository";
import { runPriceLockJob } from "@backend/lib/saas-billing/price-lock-job";
import { expireExemptions } from "@backend/lib/saas-catalog/exemption";
import { processReceivedEvents } from "@backend/lib/saas-billing/webhook";
import { secretMatches } from "@backend/lib/security/timing-safe";

const RECONCILIATION_BATCH_LIMIT = 50;

@Public()
@Controller("api/cron")
export class CronController {
  /**
   * Valida `x-cron-secret` contra `CRON_SECRET`.
   * - Sem CRON_SECRET configurado → 503 (rotina desligada).
   * - Segredo errado/ausente → 401.
   */
  private requireCronSecret(provided: string | undefined): void {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      throw new ServiceUnavailableError(
        "Rotina desativada: CRON_SECRET não configurado.",
      );
    }
    if (!secretMatches(provided, secret)) {
      throw new UnauthorizedError("Não autorizado.");
    }
  }

  // ── 1. bolten-apuracao ──────────────────────────────────────────────────

  @Post("bolten-apuracao")
  @HttpCode(200)
  async boltenApuracao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const tenantId = systemFinanceTenantId();
    const results: Record<string, unknown> = {};
    for (const space of SPACE_IDS) {
      try {
        const result = await closePreviousCompetence({ tenantId, space });
        if (result.lines > 0 || result.skipped) results[space] = result;
      } catch (error) {
        results[space] = {
          error: error instanceof Error ? error.message : "falha",
        };
      }
    }
    return { ok: true, results };
  }

  // ── 2. checkout-abandono ────────────────────────────────────────────────

  @Post("checkout-abandono")
  @HttpCode(200)
  async checkoutAbandono(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    let evaluated = 0;
    let abandoned = 0;
    for (const space of BILLING_SPACES) {
      const result = await sweepAbandonedCheckouts(space);
      evaluated += result.evaluated;
      abandoned += result.abandoned;
    }
    return { ok: true, evaluated, abandoned };
  }

  // ── 3. ciclo-vida ──────────────────────────────────────────────────────

  @Post("ciclo-vida")
  @HttpCode(200)
  async cicloVida(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const results: LifecycleCycleResult[] = [];
    for (const space of BILLING_SPACES) {
      results.push(await runCustomerLifecycleCycle(space));
    }
    const sum = (key: "transitioned" | "charges" | "emails" | "errors") =>
      results.reduce((total, r) => total + r[key], 0);
    return {
      ok: true,
      transitioned: sum("transitioned"),
      charges: sum("charges"),
      emails: sum("emails"),
      errors: sum("errors"),
      results,
    };
  }

  // ── 4. cobrancas ────────────────────────────────────────────────────────

  @Post("cobrancas")
  @HttpCode(200)
  async cobrancas(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const results = [];
    let charged = 0;
    let blocked = 0;
    for (const space of BILLING_SPACES) {
      const r = await runBillingCycle(space);
      results.push(r);
      charged += r.charged;
      blocked += r.blocked;
    }
    return { ok: true, charged, blocked, results };
  }

  // ── 5. comercial-expiracao ──────────────────────────────────────────────

  @Post("comercial-expiracao")
  @HttpCode(200)
  async comercialExpiracao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runExpirationSweep();
    return { ok: true, ...result };
  }

  // ── 6. comercial-reconciliacao ──────────────────────────────────────────

  @Post("comercial-reconciliacao")
  @HttpCode(200)
  async comercialReconciliacao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const acceptedProposals = { scanned: 0, repaired: 0, noop: 0, failed: 0 };
    const paidInitialCharges = { scanned: 0, repaired: 0, noop: 0, failed: 0 };
    const missingKickoffTasks = { scanned: 0, repaired: 0, noop: 0, failed: 0 };

    for (const space of SPACE_IDS) {
      const proposalsResult = await reconcileAcceptedProposals({
        space,
        limit: RECONCILIATION_BATCH_LIMIT,
      });
      acceptedProposals.scanned += proposalsResult.scanned;
      acceptedProposals.repaired += proposalsResult.repaired;
      acceptedProposals.noop += proposalsResult.noop;
      acceptedProposals.failed += proposalsResult.failed;

      const invoicesResult = await reconcilePaidInitialCharges({
        space,
        limit: RECONCILIATION_BATCH_LIMIT,
      });
      paidInitialCharges.scanned += invoicesResult.scanned;
      paidInitialCharges.repaired += invoicesResult.repaired;
      paidInitialCharges.noop += invoicesResult.noop;
      paidInitialCharges.failed += invoicesResult.failed;
    }

    const activeTenantIds = await listActiveTenantIds();
    for (const tenantId of activeTenantIds) {
      for (const space of SPACE_IDS) {
        const kickoffResult = await reconcileMissingKickoffTasks({
          tenantId,
          space,
          limit: RECONCILIATION_BATCH_LIMIT,
        });
        missingKickoffTasks.scanned += kickoffResult.scanned;
        missingKickoffTasks.repaired += kickoffResult.repaired;
        missingKickoffTasks.noop += kickoffResult.noop;
        missingKickoffTasks.failed += kickoffResult.failed;
      }
    }

    return {
      ok: true,
      acceptedProposals,
      paidInitialCharges,
      missingKickoffTasks,
    };
  }

  // ── 7. contratos-renovacao ──────────────────────────────────────────────

  @Post("contratos-renovacao")
  @HttpCode(200)
  async contratosRenovacao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    let checked = 0;
    let renewed = 0;
    let errors = 0;
    for (const space of SPACE_IDS) {
      const due = await listContractsDueForRenewal(space);
      checked += due.length;
      for (const contract of due) {
        try {
          const result = await renewContract(contract.id, space);
          if (result) renewed++;
        } catch (err) {
          errors++;
          try {
            await logError({
              scope: "financeiro",
              action: "billing-reprocess",
              error: err,
              message: `Falha ao renovar o contrato ${contract.id}.`,
              space,
              metadata: {
                contractId: contract.id,
                proposalId: contract.proposalId ?? undefined,
                renewalDueDate: contract.endDate,
              },
            });
          } catch {
            // logError não deveria lançar — contabilizado em errors++.
          }
        }
      }
    }
    return { ok: true, checked, renewed, errors };
  }

  // ── 8. crm-inatividade ─────────────────────────────────────────────────

  @Post("crm-inatividade")
  @HttpCode(200)
  async crmInatividade(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runDealIdleSweep();
    return { ok: true, ...result };
  }

  // ── saas-crm-sincronizar (Feature-018.2) ────────────────────────────────

  /**
   * Converge o CRM "SaaS Gestão" com o estado real das organizações: backfill
   * das já existentes e transições que não passam por gancho. Idempotente.
   */
  @Post("saas-crm-sincronizar")
  @HttpCode(200)
  async saasCrmSincronizar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await syncAllOrganizationDeals();
    return { ok: true, ...result };
  }

  // ── saas-legispro-sincronizar (Feature-024.9) ────────────────────────────

  /**
   * Cria/atualiza no Legispro o escritório de quem assinou o `erp_juridico`,
   * com os módulos do pacote operável agora. Inerte sem LEGISPRO_BRIDGE_URL e
   * LEGISPRO_PLATFORM_SECRET. Idempotente; falha de rede só vira contagem.
   */
  @Post("saas-legispro-sincronizar")
  @HttpCode(200)
  async saasLegisproSincronizar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await syncAllLegisproOrganizations();
    return { ok: true, ...result };
  }

  // ── saas-suporte-materializar (Feature-019.8) ───────────────────────────

  /**
   * Cria o Ticket na fila da agência para cada pedido do cliente SaaS que
   * ainda não virou ticket. Idempotente e seguro de repetir.
   */
  @Post("saas-suporte-materializar")
  @HttpCode(200)
  async saasSuporteMaterializar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await materializeSupportRequests();
    return { ok: true, ...result };
  }

  // ── saas-legispro-monitoramento (Feature-063) ───────────────────────────

  /**
   * Envia ao LegisPro as ações pendentes do monitoramento SIJ (mesma chave de
   * idempotência em toda tentativa) e avisa a equipe do prazo de 24 h.
   */
  @Post("saas-legispro-monitoramento")
  @HttpCode(200)
  async saasLegisproMonitoramento(
    @Headers("x-cron-secret") cronSecret?: string,
  ) {
    this.requireCronSecret(cronSecret);
    const outbox = await processMonitoringOutbox(prisma);
    const sla = await sweepMonitoringSla(prisma);
    return { ok: true, outbox, sla };
  }

  // ── saas-comunicados (Feature-053.2) ─────────────────────────────────────

  /**
   * Entrega os comunicados publicados à central de cada organização elegível.
   * Idempotente (chave por comunicado × organização × produto); só grava
   * notificação interna, nada sai por e-mail ou mensagem.
   */
  @Post("saas-comunicados")
  @HttpCode(200)
  async saasComunicados(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await materializeBroadcasts(prisma);
    return { ok: true, ...result };
  }

  // ── saas-registro-teste-retencao (Feature-076.3) ─────────────────────────

  /**
   * Apaga os registros contra teste repetido (`SaasTrialClaim`) vencidos
   * (24 meses). Idempotente; devolve só a contagem, nada sai para ninguém.
   */
  @Post("saas-registro-teste-retencao")
  @HttpCode(200)
  async saasRegistroTesteRetencao(
    @Headers("x-cron-secret") cronSecret?: string,
  ) {
    this.requireCronSecret(cronSecret);
    const result = await purgeExpiredTrialClaims(prisma);
    return { ok: true, ...result };
  }

  // ── auth-social-tickets-limpeza (Feature-076.4) ─────────────────────────

  /**
   * Apaga os tickets do login social usados ou vencidos há mais de 24 h (têm
   * dados mínimos da identidade). Idempotente; devolve só a contagem.
   */
  @Post("auth-social-tickets-limpeza")
  @HttpCode(200)
  async authSocialTicketsLimpeza(
    @Headers("x-cron-secret") cronSecret?: string,
  ) {
    this.requireCronSecret(cronSecret);
    const result = await purgeSocialTickets(prisma);
    return { ok: true, ...result };
  }

  // ── saas-lista-espera-retencao (Feature-055.3) ───────────────────────────

  /**
   * Anonimiza os inscritos de listas fechadas há mais de 3 meses (nome, e-mail
   * e interesse). Idempotente, em lotes de 500; nada sai para ninguém.
   */
  @Post("saas-lista-espera-retencao")
  @HttpCode(200)
  async saasListaEsperaRetencao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await anonymizeClosedWaitlists(prisma);
    return { ok: true, ...result };
  }

  // ── saas-fidelidade-processar (Feature-056.2) ────────────────────────────

  /**
   * Aprova os marcos de fidelidade que venceram a carência (crédito ou
   * assentos, só se a cobrança continua paga) e expira o crédito vencido.
   * Idempotente e seguro de repetir: cada marco tem chave única e trava.
   */
  @Post("saas-fidelidade-processar")
  @HttpCode(200)
  async saasFidelidadeProcessar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await processLoyalty(prisma);
    return { ok: true, ...result };
  }

  // ── saas-recuperacao (Feature-057.2) ─────────────────────────────────────

  /**
   * Detecta oportunidades de recuperação (teste vencendo ou vencido, pagamento
   * pendente, cancelamento pedido, inatividade, onboarding abandonado), manda a
   * mensagem pela central do cliente conforme as regras e marca como recuperado
   * quem regularizou. Canal INTERNO; idempotente por chave de tentativa.
   */
  @Post("saas-recuperacao")
  @HttpCode(200)
  async saasRecuperacao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runRecovery(prisma);
    return { ok: true, ...result };
  }

  // ── saas-risco-alertar (Feature-021.4) ───────────────────────────────────

  /**
   * Avisa os Masters dos clientes SaaS em risco alto de cancelar, uma vez por
   * organização e por semana. Idempotente; só lê dados do cliente.
   */
  @Post("saas-risco-alertar")
  @HttpCode(200)
  async saasRiscoAlertar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await alertHighRisk(prisma);
    return { ok: true, ...result };
  }

  // ── saas-indicacao-processar (Feature-021.6) ─────────────────────────────

  /**
   * Converte as indicações cuja organização já pagou a primeira cobrança:
   * recompensa em assentos (indicação) ou comissão a pagar (afiliado).
   * Idempotente e seguro de repetir.
   */
  @Post("saas-indicacao-processar")
  @HttpCode(200)
  async saasIndicacaoProcessar(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await processConversions(prisma);
    return { ok: true, ...result };
  }

  // ── saas-assinaturas e saas-conciliacao (Feature-022.6) ──────────────────

  /**
   * Régua das assinaturas SaaS: atraso, leitura, suspensão, fim e cobrança do
   * próximo período. Com a cobrança desligada (e sempre em produção, até o modo
   * live existir) não abre transação. O estado é o do relógio: um job atrasado
   * nunca estende o acesso.
   */
  @Post("saas-assinaturas")
  @HttpCode(200)
  async saasAssinaturas(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    // Feature-075: preço travado do LegisPro (aviso, proposta, fim sem aceite)
    // ANTES da régua, para a renovação já sair na versão aceita. Nunca derruba
    // a régua: falha vira `null` na resposta.
    const priceLock = await runPriceLockJob(prisma).catch(() => null);
    const result = await runSubscriptionJob(prisma);
    // Bug-042: encerra isenções com prazo vencido (independe do modo de cobrança).
    const exemptions = await expireExemptions().catch(() => null);
    // 033.A6: avisos de renovação (5 dias antes e no dia), cobrança gerada,
    // pagamento confirmado e falha. Só com a cobrança ligada; nunca lança.
    const notices = isMercadoPagoMode(result.mode)
      ? await runBillingNotices(prisma)
      : null;
    // Feature-035: pago, Pix pendente/vencido, recusa e encerramento para a
    // equipe (idempotente; nunca lança).
    const business = isMercadoPagoMode(result.mode)
      ? await runSaasBusinessNotices(prisma)
      : null;
    return {
      ok: true,
      ...result,
      notices,
      business,
      exemptions,
      priceLock,
    };
  }

  /**
   * Conciliação com o provedor: reprocessa eventos que ficaram na caixa de
   * entrada e relê as tentativas abertas ou aprovadas (pega estorno, chargeback
   * e webhook perdido). Divergência vira pendência, nunca aprovação.
   */
  @Post("saas-conciliacao")
  @HttpCode(200)
  async saasConciliacao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    if (resolveSaasBillingMode() === "off") {
      return { ok: true, ran: false };
    }
    const provider = getSaasBillingProvider();
    if (!provider) return { ok: true, ran: false };
    const now = new Date();
    const events = await processReceivedEvents(prisma, { provider, now });
    const attempts = await reconcileAttempts(prisma, { provider, now });
    return { ok: true, ran: true, events, attempts };
  }

  // ── 9. distribuicao-socios ──────────────────────────────────────────────

  @Post("distribuicao-socios")
  @HttpCode(200)
  async distribuicaoSocios(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const now = new Date();
    const prevMonthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    const year = prevMonthDate.getUTCFullYear();
    const month = prevMonthDate.getUTCMonth() + 1;

    let created = 0;
    for (const space of SPACE_IDS) {
      if (!getSpace(space).showProfitDistribution) continue;
      created += await generatePartnerPayouts(
        space,
        { mode: "month", year, month },
        systemFinanceTenantId(),
      );
    }
    return { ok: true, created, year, month };
  }

  // ── 10. email-horario-comercial ─────────────────────────────────────────

  @Post("email-horario-comercial")
  @HttpCode(200)
  async emailHorarioComercial(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runEmailBusinessHoursSweep();
    return { ok: true, ...result };
  }

  // ── 11. fechamento-horas ────────────────────────────────────────────────

  @Post("fechamento-horas")
  @HttpCode(200)
  async fechamentoHoras(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const tenantId = systemFinanceTenantId();
    const results = [];
    for (const space of SPACE_IDS) {
      results.push(await generateMonthlyDrafts({ tenantId, space }));
    }
    return { ok: true, results };
  }

  // ── 12. financeiro-recorrentes ──────────────────────────────────────────

  @Post("financeiro-recorrentes")
  @HttpCode(200)
  async financeiroRecorrentes(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    let created = 0;
    for (const space of SPACE_IDS) {
      created += await generateRecurringInvoices(undefined, space);
    }
    return { ok: true, created };
  }

  // ── 13. lembretes-editorial ─────────────────────────────────────────────

  @Post("lembretes-editorial")
  @HttpCode(200)
  async lembretesEditorial(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await sendEditorialReminders();
    return result;
  }

  // ── 14. metas-fechamento ────────────────────────────────────────────────

  @Post("metas-fechamento")
  @HttpCode(200)
  async metasFechamento(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const tenantId = systemFinanceTenantId();
    const calendar = await getTicketCalendar();
    const results = [];
    for (const space of SPACE_IDS) {
      if (!isGoalsAvailableIn(getSpace(space))) continue;
      results.push(
        await closePendingGoalMonths({ tenantId, space }, { calendar }),
      );
    }
    // Meta da empresa (Feature-005): mesmo fechamento, sobre a soma dos
    // espaços consolidados — o snapshot congela o mês como nos espaços.
    results.push(
      await closePendingGoalMonths(
        { tenantId, space: COMPANY_GOAL_SPACE },
        { calendar },
      ),
    );
    return { ok: true, results };
  }

  // ── 15. notificacoes-email ──────────────────────────────────────────────

  @Post("notificacoes-email")
  @HttpCode(200)
  async notificacoesEmail(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runEmailEscalationSweep();
    return { ok: true, ...result };
  }

  // ── 16. notificacoes-telegram ───────────────────────────────────────────

  @Post("notificacoes-telegram")
  @HttpCode(200)
  async notificacoesTelegram(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runTelegramDispatchSweep();
    return { ok: true, ...result };
  }

  // ── 17. postiz-dispatch ─────────────────────────────────────────────────

  @Post("postiz-dispatch")
  @HttpCode(200)
  async postizDispatch(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    return { ok: true, ...(await dispatchDuePostizJobs()) };
  }

  // ── 17b. pagamentos-reconciliacao ──────────────────────────────────────

  @Post("pagamentos-reconciliacao")
  @HttpCode(200)
  async pagamentosReconciliacao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await reconcilePendingPayments();
    return { ok: true, ...result };
  }

  // ── 18. precos-recalculo ────────────────────────────────────────────────

  @Post("precos-recalculo")
  @HttpCode(200)
  async precosRecalculo(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const total = { checked: 0, changed: 0, errors: 0 };
    const bySpace: Record<
      string,
      { checked: number; changed: number; errors: number }
    > = {};
    for (const space of SPACE_IDS.filter((s) => s !== "particular")) {
      const r = await recalculateAllPrices(space, systemPricingTenantId());
      bySpace[space] = r;
      total.checked += r.checked;
      total.changed += r.changed;
      total.errors += r.errors;
    }
    return { ok: true, ...total, bySpace };
  }

  // ── 19. provedores-operacoes ────────────────────────────────────────────

  @Post("provedores-operacoes")
  @HttpCode(200)
  async provedoresOperacoes(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const startedAt = Date.now();
    const results: ExecutorResult[] = [];
    for (const space of BILLING_SPACES) {
      const left = EXECUTOR_BUDGET_MS - (Date.now() - startedAt);
      if (left <= 0) break;
      results.push(await runProviderExecutor({ space, budgetMs: left }));
    }
    const sum = (
      key:
        | "applied"
        | "retried"
        | "escalated"
        | "outcomeUnknown"
        | "recoveredExpiredLeases"
        | "verified"
        | "stale",
    ) => results.reduce((total, r) => total + r[key], 0);

    return {
      ok: true,
      applied: sum("applied"),
      retried: sum("retried"),
      escalated: sum("escalated"),
      outcomeUnknown: sum("outcomeUnknown"),
      recoveredExpiredLeases: sum("recoveredExpiredLeases"),
      verified: sum("verified"),
      stale: sum("stale"),
      partial: results.length < BILLING_SPACES.length,
      results,
    };
  }

  // ── 20. prospect-scrape-reaper ──────────────────────────────────────────

  @Post("prospect-scrape-reaper")
  @HttpCode(200)
  async prospectScrapeReaper(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const reaped = await reapStaleScrapeJobs();
    return { ok: true, reaped };
  }

  // ── 21. retencao ────────────────────────────────────────────────────────

  @Post("retencao")
  @HttpCode(200)
  async retencao(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const result = await runRetention();
    return { ok: true, ...result };
  }

  // ── 22. tarefas-atividade ───────────────────────────────────────────────

  @Post("tarefas-atividade")
  @HttpCode(200)
  async tarefasAtividade(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const activity = await runActivityMonitorSweep();
    const weeklyTarget = await runWeeklyTargetMonitorSweep();
    const timerAutoPause = await runTimerAutoPauseSweep();
    const overdueReminder = await runOverdueTaskReminderSweep();
    return {
      ok: true,
      activity,
      weeklyTarget,
      timerAutoPause,
      overdueReminder,
    };
  }

  // ── 23. tickets-aprovacao-escalonamento ─────────────────────────────────

  @Post("tickets-aprovacao-escalonamento")
  @HttpCode(200)
  async ticketsAprovacaoEscalonamento(
    @Headers("x-cron-secret") cronSecret?: string,
    @Query("dryRun") dryRunParam?: string,
  ) {
    this.requireCronSecret(cronSecret);
    const dryRun = dryRunParam === "1";
    const result = await runTicketApprovalEscalationSweep({ dryRun });
    return { ok: true, ...result };
  }

  // ── 24. tickets-fila-sla ────────────────────────────────────────────────

  @Post("tickets-fila-sla")
  @HttpCode(200)
  async ticketsFilaSla(
    @Headers("x-cron-secret") cronSecret?: string,
    @Query("dryRun") dryRunParam?: string,
  ) {
    this.requireCronSecret(cronSecret);
    const dryRun = dryRunParam === "1";
    const result = await runTicketQueueSweep({ dryRun });
    return { ok: true, ...result };
  }

  // ── 25. wa-flows ────────────────────────────────────────────────────────

  @Post("wa-flows")
  @HttpCode(200)
  async waFlows(@Headers("x-cron-secret") cronSecret?: string) {
    this.requireCronSecret(cronSecret);
    const jobs = await advanceDueInstances();
    let sent = 0;
    let failed = 0;
    let paused = 0;
    let lastError: string | undefined;
    for (const job of jobs) {
      try {
        await gwJson<{ message: WaMessage }>(`/sessions/${job.account}/send`, {
          method: "POST",
          body: JSON.stringify({
            jid: job.jid,
            text: job.text,
            sender: { type: "flow", automationId: job.flowId },
          }),
        });
        sent++;
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err;
        if (isSendPausedError(err)) {
          await cancelFlowInstanceOnPausedSend(job);
          paused++;
          continue;
        }
        await rescheduleFailedFlowStep(job);
        failed++;
        lastError = err.message;
      }
    }
    if (failed > 0) {
      await logWarn({
        scope: "whatsapp.flows",
        action: "cron-send",
        message: `${failed} passo(s) de fluxo não enviados — nova tentativa agendada`,
        metadata: { sent, failed, lastError },
      });
    }
    if (paused > 0) {
      await logWarn({
        scope: "whatsapp.flows",
        action: "cron-send-paused",
        message: `${paused} fluxo(s) encerrado(s): envio pausado na conta`,
        metadata: { sent, paused },
      });
    }
    return { ok: true, advanced: jobs.length, sent, failed, paused };
  }
}
