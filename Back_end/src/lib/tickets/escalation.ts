/**
 * Encaminhamento ao SEGUNDO aprovador quando o principal não responde.
 *
 * Roda num cron (`/api/cron/tickets-aprovacao-escalonamento`), nunca dentro da
 * triagem: quem decide se alguém demorou é o relógio, não um clique.
 *
 * ---- De onde vêm o prazo e o 2º aprovador ----
 *
 * SÓ do snapshot gravado no token de emissão (ver `approval-snapshot.ts`). Este
 * módulo NÃO lê `TicketApproverConfig`: a configuração de hoje não tem voz
 * sobre um pedido emitido ontem. Mudar o prazo, trocar ou remover o
 * secundário afeta apenas os pedidos seguintes.
 *
 * Um pedido é elegível quando:
 *
 *   o link do PRINCIPAL (`approverOrder = 1`) está sem resposta e sem ter sido
 *   superado, o chamado continua esperando aval, o snapshot foi tirado e tem
 *   2º aprovador, e o instante congelado (`escalationDueAt`) já passou.
 *
 * ---- O que NÃO escala, de propósito ----
 *
 * - pedido sem 2º aprovador no snapshot — escolha válida, não erro;
 * - pedido de antes do snapshot existir (`escalationSnapshotAt` nulo). Calcular
 *   o prazo dele pela configuração de hoje seria INVENTAR um valor histórico e
 *   aplicar uma mudança retroativa em silêncio. Ele é contado em
 *   `legacyWithoutSnapshot` e segue com o principal, que ainda pode decidir;
 * - chamado sem link de principal — o solicitante decide por si mesmo;
 * - chamado já respondido, adiado, recusado ou que virou gratuito — o
 *   `triageState` deixou de ser "aguardando" e a consulta nem o encontra.
 *
 * Encaminhar NUNCA decide nada: o chamado segue `AWAITING_CLIENT_APPROVAL`,
 * com a exposição contando no limite. A autorização financeira não se
 * dissolve pelo tempo.
 *
 * ---- Tudo-ou-nada, e o e-mail faz parte do tudo ----
 *
 *   supera o link do principal → marca o chamado → emite o do secundário →
 *   envia o e-mail ao secundário
 *
 * numa única transação. Se o SMTP falhar, nada disso vale: o link do principal
 * continua funcionando e o próximo ciclo tenta de novo. Gravar primeiro e
 * enviar depois deixaria, no pior caso, o link do principal superado e o do
 * secundário nunca entregue: um chamado que ninguém consegue mais decidir, sem
 * ninguém saber. O preço da escolha é o contrário raro — se o e-mail sair e o
 * commit falhar, o secundário recebe duas vezes (mesmo risco residual aceito em
 * `sendProposalByEmail`).
 *
 * ---- Execuções sobrepostas são inofensivas ----
 *
 * Não há agendador interno (o Next não tem; o n8n só dispara o endpoint), então
 * dois ciclos podem se encontrar: um retry do n8n, duas instâncias. A
 * segurança não depende de evitá-los, e sim de cada passo ser idempotente no
 * BANCO: o `updateMany` que supera o link e o que marca `approvalEscalatedAt`
 * são compare-and-swap, e o segundo ciclo perde a corrida (`EscalationRaceLost`)
 * sem enviar nada. Há teste com dois ciclos simultâneos.
 *
 * ---- Tenant explícito (D18, etapa 10) ----
 *
 * A varredura filtra `tenantId = TICKETS_TENANT_ID` no BANCO, nunca confia em
 * só existir um tenant hoje. Sem isso, o dia em que outro tenant tiver
 * chamados, este cron emitiria token e e-mail de aprovação para pedidos que
 * não são dele — usando a configuração e os aprovadores do `leadforge`. O
 * filtro entra no objeto `aguardando`, compartilhado pelas DUAS consultas
 * (candidatos e a contagem de legados), para não existir caminho sem ele.
 */

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { logWarn } from "@backend/lib/observability/logger";
import { getTicketForm } from "./form-config";
import { createApprovalToken, supersedeOpenApprovalTokens } from "./approval";
import { escalationSubject, renderTriageEmail } from "./email";
import { logTicketEvent } from "./repository";
import { notifyTicketTeamSafe } from "./notifications";
import { TICKETS_TENANT_ID } from "./scope";

/** Teto por ciclo — um cron não deve segurar o processo por minutos. */
export const DEFAULT_BATCH_LIMIT = 100;

/**
 * Orçamento de tempo de um ciclo. A rota tem `maxDuration = 60` e o n8n corta a
 * chamada em 55s; um ciclo que passasse disso seria morto no meio de uma
 * transação. Melhor parar antes, devolver `partial` e deixar o resto para o
 * próximo ciclo — o que sobrou continua elegível.
 */
export const DEFAULT_BUDGET_MS = 45_000;

/**
 * SMTP dentro da transação (ver o cabeçalho): o teto precisa cobrir a
 * abertura da conexão + envio, com folga, ou a transação cai por timeout
 * legítimo e o encaminhamento nunca se completa.
 */
const ESCALATION_TX_TIMEOUT_MS = 30_000;

/** No modo simulação, quantos ids devolver — o bastante para conferir. */
const DRY_RUN_SAMPLE = 20;

export interface EscalationSweepOptions {
  /** O "agora" da varredura. Nos testes, é como o tempo passa. */
  now?: Date;
  /**
   * Simulação: diz o que SERIA encaminhado e não toca em nada — nem e-mail,
   * nem token, nem chamado. É como se testa o cron antes de ativá-lo.
   */
  dryRun?: boolean;
  batchLimit?: number;
  budgetMs?: number;
}

export interface EscalationSweepResult {
  dryRun: boolean;
  /** Pedidos com o prazo congelado já vencido que foram examinados. */
  checked: number;
  escalated: number;
  /** Prazo vencido e encaminhamento tentado, mas o SMTP falhou. Tenta de novo. */
  emailFailed: number;
  /**
   * Pedidos anteriores ao snapshot, ainda pendentes. NÃO são escalados
   * automaticamente — ver o cabeçalho. Fica visível aqui para ninguém
   * descobrir por acaso que existem.
   */
  legacyWithoutSnapshot: number;
  /** O orçamento de tempo acabou antes de examinar todos; o resto fica para o próximo ciclo. */
  partial: boolean;
  /** Só no modo simulação. */
  wouldEscalate?: number;
  ticketIds?: string[];
}

/** Perdeu a corrida (alguém respondeu, ou outro ciclo chegou antes) — desfaz sem ser erro. */
class EscalationRaceLost extends Error {}

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
}

export async function runTicketApprovalEscalationSweep(
  options: EscalationSweepOptions = {},
): Promise<EscalationSweepResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const batchLimit = options.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const inicio = Date.now();

  const result: EscalationSweepResult = {
    dryRun,
    checked: 0,
    escalated: 0,
    emailFailed: 0,
    legacyWithoutSnapshot: 0,
    partial: false,
  };

  // O tenant é a PRIMEIRA condição, e vale para as duas consultas abaixo
  // (candidatos e legados) por ser o mesmo objeto — ver o cabeçalho, D18.
  const aguardando = {
    tenantId: TICKETS_TENANT_ID,
    deletedAt: null,
    triageState: "AWAITING_CLIENT_APPROVAL" as const,
    approvalEscalatedAt: null,
  };

  // Os legados, só para tornar visível. Não entram na varredura.
  result.legacyWithoutSnapshot = await prisma.ticketApprovalToken.count({
    where: {
      approverOrder: 1,
      usedAt: null,
      supersededAt: null,
      escalationSnapshotAt: null,
      ticket: aguardando,
    },
  });

  // O vencimento é filtrado NO BANCO. Filtrar em memória depois de um
  // `take` faria os N pedidos mais antigos ainda não vencidos esconderem os
  // vencidos que vêm depois deles — a varredura ficaria cega justamente
  // quando há muito o que encaminhar.
  const candidatos = await prisma.ticketApprovalToken.findMany({
    where: {
      approverOrder: 1,
      usedAt: null,
      supersededAt: null,
      escalationSnapshotAt: { not: null },
      snapshotSecondaryEmail: { not: null },
      escalationDueAt: { lte: now },
      ticket: aguardando,
    },
    orderBy: { escalationDueAt: "asc" },
    take: batchLimit,
    select: {
      ticketId: true,
      approverEmail: true,
      snapshotSecondaryEmail: true,
      snapshotResponseHours: true,
      snapshotBusinessHoursOnly: true,
      ticket: { select: { tenantId: true, space: true } },
    },
  });

  const simulados: string[] = [];

  for (const c of candidatos) {
    if (Date.now() - inicio >= budgetMs) {
      result.partial = true;
      break;
    }
    result.checked++;

    const secundario = c.snapshotSecondaryEmail as string;
    // Um secundário igual a quem já recebeu não seria encaminhamento: a mesma
    // pessoa receberia de novo.
    if (secundario === c.approverEmail) continue;

    const form = getTicketForm(c.ticket.space);
    if (!form) continue;

    if (dryRun) {
      simulados.push(c.ticketId);
      continue;
    }

    try {
      await prisma.$transaction(
        async (tx) => {
          // Ordem de locks: TOKEN antes do CHAMADO — a mesma de
          // `consumeApprovalToken`. Invertida, um clique do principal no
          // instante do encaminhamento travaria as duas transações uma na
          // outra.
          const superados = await supersedeOpenApprovalTokens(tx, {
            ticketId: c.ticketId,
            reason: "ESCALATED_TO_SECONDARY",
            now,
          });
          if (superados === 0) throw new EscalationRaceLost();

          // Compare-and-swap: só UM ciclo (ou processo) consegue marcar. Se
          // o principal respondeu entre a consulta e aqui, o estado deixou
          // de ser "aguardando" e a contagem vem zero.
          const marcado = await tx.ticket.updateMany({
            where: {
              id: c.ticketId,
              triageState: "AWAITING_CLIENT_APPROVAL",
              approvalEscalatedAt: null,
            },
            data: { approvalEscalatedAt: now },
          });
          if (marcado.count === 0) throw new EscalationRaceLost();

          // O token do secundário NÃO leva snapshot: ele não escala de novo.
          const token = await createApprovalToken(tx, {
            ticketId: c.ticketId,
            now,
            approverEmail: secundario,
            approverOrder: 2,
          });

          const ticket = await tx.ticket.findUniqueOrThrow({
            where: { id: c.ticketId },
          });
          const linkedClients = ticket.projectPlanId
            ? await tx.meeting.findMany({
                where: {
                  projectPlanId: ticket.projectPlanId,
                  tenantId: TICKETS_TENANT_ID,
                  space: ticket.space,
                  deletedAt: null,
                  clientId: { not: null },
                },
                select: { clientId: true },
                distinct: ["clientId"],
                take: 2,
              })
            : [];
          const linkedClientId =
            linkedClients.length === 1 ? linkedClients[0].clientId : null;
          const partnerBrand = linkedClientId
            ? await tx.clientBrand.findFirst({
                where: {
                  clientId: linkedClientId,
                  tenantId: TICKETS_TENANT_ID,
                  logoData: { not: null },
                },
                select: { clientId: true },
              })
            : null;
          const emailForm = partnerBrand
            ? {
                ...form,
                brand: {
                  ...form.brand,
                  partnerLogoUrl: `${baseUrl()}/api/public/clientes/${partnerBrand.clientId}/logo`,
                },
              }
            : form;
          // Sem `try/catch`: uma falha aqui derruba a transação inteira, e é
          // exatamente o que se quer (ver o cabeçalho). O sender não lança —
          // devolve `success: false` —, então conferimos.
          //
          // Sem CC: o HTML inclui token/link de aprovação exclusivo do
          // secundário (`ticket.approval_escalated`, ccDispatchSupported:false).
          // senderProfile SUPPORT via registry — From alias, envelope intacto.
          const dispatch = await resolveEmailDispatch({
            eventKey: "ticket.approval_escalated",
            tenantId: ticket.tenantId,
            space: ticket.space,
            to: secundario,
            clientId: ticket.clientId,
          });
          const envio = await sendEmail({
            to: secundario,
            ...(dispatch.senderProfile
              ? { senderProfile: dispatch.senderProfile }
              : {}),
            subject: escalationSubject(ticket, emailForm),
            html: renderTriageEmail(ticket, emailForm, {
              approvalUrl: `${baseUrl()}/chamados/aprovacao?t=${token}`,
              escalated: true,
            }),
          });
          if (envio?.success !== true) throw new Error("smtp");
        },
        { timeout: ESCALATION_TX_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof EscalationRaceLost) continue;
      result.emailFailed++;
      // Sem e-mail nem corpo do chamado: só o suficiente para investigar.
      await logWarn({
        scope: "tickets-escalonamento",
        action: "falha-encaminhamento",
        message:
          "Encaminhamento ao segundo aprovador não concluído; será tentado no próximo ciclo.",
        tenantId: c.ticket.tenantId,
        space: c.ticket.space,
        metadata: { ticketId: c.ticketId },
      });
      continue;
    }

    result.escalated++;
    // A trilha vem DEPOIS do commit: um evento sobre algo que foi desfeito
    // seria pior que a ausência dele.
    await logTicketEvent({
      space: c.ticket.space,
      ticketId: c.ticketId,
      type: "ticket.approval_escalated",
      message:
        "Pedido de autorização encaminhado ao segundo aprovador: o principal não respondeu no prazo.",
      // O prazo é o CONGELADO na emissão — o que o principal viu prometido —,
      // não o que a configuração diz hoje.
      metadata: {
        responseDeadlineHours: c.snapshotResponseHours,
        countBusinessHoursOnly: c.snapshotBusinessHoursOnly,
      },
    });
    // O token do secundário existe só no e-mail que acabou de sair; esta
    // notificação não o conhece.
    await notifyTicketTeamSafe(c.ticketId, {
      kind: "approval_escalated",
      occurredAt: now,
    });
  }

  if (dryRun) {
    result.wouldEscalate = simulados.length;
    result.ticketIds = simulados.slice(0, DRY_RUN_SAMPLE);
  }
  return result;
}
