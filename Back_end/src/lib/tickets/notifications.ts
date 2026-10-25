/**
 * Notificações NA PLATAFORMA dos chamados — sino, contador e aviso na tela.
 *
 * Reaproveita a Central de Notificações (`lib/notificacoes`): esta camada só
 * decide QUEM é avisado e COM QUE TEXTO, e grava na mesma tabela que o sino já
 * lê. Não há canal novo, nem tabela paralela, nem push nativo.
 *
 * O que este módulo garante por construção:
 *
 * - **Nunca recebe um token de aprovação.** A assinatura só aceita o id do
 *   chamado e o que aconteceu; o link de aprovação não passa por aqui, então
 *   não há como ele vazar para uma notificação, que é lida por várias
 *   pessoas e fica gravada.
 * - **Cada destinatário recebe cada ocorrência uma vez.** A chave de
 *   idempotência (`dedupKey`) inclui o chamado, a ocorrência e o usuário, e
 *   quem a faz valer é o índice único do banco — não um "já existe?" em
 *   código, que duas execuções concorrentes furariam.
 * - **Isolamento por tenant e por espaço.** A notificação nasce com o
 *   `tenantId` e o `space` DO CHAMADO, e os destinatários saem do mesmo par.
 */

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api-errors";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { filterUsersWithNotificationEnabled } from "@backend/lib/notificacoes/preferences";
import { logWarn } from "@backend/lib/observability/logger";
import { displayProtocol } from "./protocol";
import { assertTicketsAccess, TICKETS_TENANT_ID } from "./scope";

export type TicketNotificationEvent =
  /** A OS foi efetivamente criada. Ocorre uma vez por chamado. */
  | { kind: "opened" }
  /** A triagem pediu autorização. `occurredAt` = quando o pedido nasceu. */
  | { kind: "approval_requested"; occurredAt: Date }
  /** O principal não respondeu; o pedido foi ao secundário. */
  | { kind: "approval_escalated"; occurredAt: Date }
  | {
      kind: "client_decision";
      decision: "APPROVED" | "REJECTED" | "DEFERRED";
      /** Quando o aprovador decidiu. */
      occurredAt: Date;
      deferredUntil?: Date | null;
    }
  /**
   * Fila e SLA (2C, etapa 8, `docs/tickets-2c-fila-sla.md`, seção 3.7) — a
   * varredura (`queue-sweep.ts`) detecta e avisa a equipe no sino.
   * `slaStartDueAt` É a ocorrência (ver `occurrenceOf`): uma reclassificação
   * que move o prazo gera um alerta NOVO, nunca reaproveita o antigo.
   */
  | { kind: "sla_at_risk"; slaStartDueAt: Date }
  | { kind: "sla_breached"; slaStartDueAt: Date }
  /** 2D: o solicitante pediu correção — o MESMO chamado foi reaberto. */
  | { kind: "closure_contested"; occurredAt: Date };

/**
 * Tipos gravados em `Notification.type`. Mesmos nomes da trilha comercial
 * (`CommercialFlowEvent`), para o sino e a trilha falarem a mesma língua — e
 * todos começam com `ticket.`, que é o que o sino usa para reconhecê-los.
 */
export const TICKET_NOTIFICATION_PREFIX = "ticket.";

function typeOf(event: TicketNotificationEvent): string {
  switch (event.kind) {
    case "opened":
      return "ticket.created";
    case "approval_requested":
      return "ticket.approval_requested";
    case "approval_escalated":
      return "ticket.approval_escalated";
    case "client_decision":
      return event.decision === "APPROVED"
        ? "ticket.client_approved"
        : event.decision === "REJECTED"
          ? "ticket.client_rejected"
          : "ticket.client_deferred";
    case "sla_at_risk":
      return "ticket.sla_at_risk";
    case "sla_breached":
      return "ticket.sla_breached";
    case "closure_contested":
      return "ticket.requester_contested";
  }
}

/**
 * Identifica a OCORRÊNCIA, não só o tipo. Um chamado que for reaberto no
 * futuro gera outra decisão, e ela não pode ser engolida por já existir uma
 * notificação "aprovado" antiga para o mesmo chamado.
 *
 * `sla_at_risk`/`sla_breached`: a ocorrência é o PRAZO (`slaStartDueAt`), não
 * um instante de disparo — seção 3.7: "dedupKey = tipo + chamado +
 * `slaStartDueAt` + usuário". Enquanto o prazo não muda, rodar a varredura de
 * novo não duplica o alerta; uma reclassificação que move o prazo gera uma
 * ocorrência nova, automaticamente, sem código extra aqui.
 */
function occurrenceOf(event: TicketNotificationEvent): string {
  switch (event.kind) {
    case "opened":
      return "once";
    case "sla_at_risk":
    case "sla_breached":
      return event.slaStartDueAt.toISOString();
    default:
      return event.occurredAt.toISOString();
  }
}

const MAX_SUBJECT = 100;

function short(text: string | null | undefined): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > MAX_SUBJECT ? `${t.slice(0, MAX_SUBJECT - 1)}…` : t;
}

/**
 * Título e mensagem — TEXTO PURO (o sino os renderiza como texto, e a API
 * nativa do navegador não interpreta marcação). Sem nome, e-mail nem telefone
 * do solicitante, sem valores e sem o motivo de uma recusa: quem precisa
 * deles abre a OS, onde o acesso é controlado.
 */
function textOf(
  event: TicketNotificationEvent,
  os: string,
  subject: string,
): { title: string; message: string } {
  switch (event.kind) {
    case "opened":
      return {
        title: `Novo chamado ${os}`,
        message: `${subject || "Sem assunto"} — aguardando triagem.`,
      };
    case "approval_requested":
      return {
        title: `Aprovação pendente — ${os}`,
        message:
          "O chamado aguarda a autorização do aprovador para ser executado.",
      };
    case "approval_escalated":
      return {
        title: `Aprovação encaminhada — ${os}`,
        message:
          "O primeiro aprovador não respondeu no prazo; o pedido foi ao segundo aprovador.",
      };
    case "client_decision":
      if (event.decision === "APPROVED") {
        return {
          title: `Chamado aprovado — ${os}`,
          message: "A execução foi autorizada e está liberada.",
        };
      }
      if (event.decision === "REJECTED") {
        return {
          title: `Chamado recusado — ${os}`,
          message: "A execução foi recusada. O motivo está registrado na OS.",
        };
      }
      return {
        title: `Chamado adiado — ${os}`,
        message: event.deferredUntil
          ? `Atendimento adiado até ${event.deferredUntil.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. O motivo está registrado na OS.`
          : "Atendimento adiado. O motivo está registrado na OS.",
      };
    case "sla_at_risk":
      return {
        title: `SLA em risco — ${os}`,
        message: "O prazo para iniciar o atendimento está próximo de vencer.",
      };
    case "sla_breached":
      return {
        title: `SLA vencido — ${os}`,
        message:
          "O prazo para iniciar o atendimento venceu sem que a execução tivesse começado.",
      };
    case "closure_contested":
      return {
        title: `Contestação recebida — ${os}`,
        message:
          "O solicitante pediu correção e o chamado foi reaberto com prioridade urgente. O motivo está registrado na OS.",
      };
  }
}

/**
 * Quem faz parte da equipe do espaço: usuários ATIVOS que, ao mesmo tempo,
 *
 * - são administradores OU foram atribuídos ao espaço (a mesma regra de
 *   `activity-monitor` e do cadastro de usuários — quem enxerga os chamados
 *   do espaço), e
 * - provam autorização no tenant do chamado.
 *
 * Para `leadforge`, D17 reutiliza `assertTicketsAccess`: vínculo ativo,
 * Master ou a exceção legada estrita (nenhum vínculo, tenant ativo). Conta
 * desativada, sem permissão no espaço ou com vínculo revogado fica fora. Para
 * outro tenant, permanece obrigatório um vínculo ativo — esta função não
 * amplia o escopo single-tenant de Tickets.
 */
export async function resolveTicketTeam(
  tenantId: string,
  space: string,
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      active: true,
      OR: [{ role: "admin" }, { spaces: { has: space } }],
    },
    select: {
      id: true,
      tenantMemberships: {
        where: { tenantId, active: true },
        select: { tenantId: true },
      },
    },
  });

  if (tenantId !== TICKETS_TENANT_ID) {
    return users.filter((u) => u.tenantMemberships.length > 0).map((u) => u.id);
  }

  const authorized = await Promise.all(
    users.map(async (user) => {
      try {
        await assertTicketsAccess(user);
        return user.id;
      } catch (error) {
        // D17 falha fechado somente para a negativa esperada de autorização.
        // Erro de banco/infra continua subindo; não é tratado como "sem acesso".
        if (error instanceof ForbiddenError) return null;
        throw error;
      }
    }),
  );
  return authorized.filter((id): id is string => id !== null);
}

export interface TicketNotifyResult {
  recipients: number;
  /** Notificações NOVAS gravadas; as que já existiam não contam. */
  created: number;
}

/**
 * Avisa a equipe do espaço sobre o que aconteceu no chamado. Idempotente:
 * chamar de novo com o mesmo evento não grava nada.
 */
export async function notifyTicketTeam(
  ticketId: string,
  event: TicketNotificationEvent,
  options: {
    /**
     * Quem PRATICOU a ação não precisa ser avisado dela: receber "aprovação
     * pendente" por ter acabado de concluir a triagem é ruído, e ruído
     * ensina a ignorar o sino.
     */
    excludeUserId?: string | null;
  } = {},
): Promise<TicketNotifyResult> {
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, deletedAt: null },
    select: {
      id: true,
      tenantId: true,
      space: true,
      protocol: true,
      code: true,
      subject: true,
    },
  });
  if (!ticket) return { recipients: 0, created: 0 };

  const candidatos = (
    await resolveTicketTeam(ticket.tenantId, ticket.space)
  ).filter((id) => id !== options.excludeUserId);
  // Quem desligou "Alertas de chamados e SLA" não recebe: o aviso nem é
  // criado (uma consulta para a equipe toda).
  const equipe = await filterUsersWithNotificationEnabled(
    ticket.tenantId,
    candidatos,
    "ticket",
  );
  if (equipe.length === 0) return { recipients: 0, created: 0 };

  const os = displayProtocol(ticket);
  const type = typeOf(event);
  const { title, message } = textOf(event, os, short(ticket.subject));
  const ocorrencia = occurrenceOf(event);

  const { created } = await createNotificationsIdempotent(
    prisma,
    equipe.map((userId) => ({
      tenantId: ticket.tenantId,
      space: ticket.space,
      userId,
      type,
      title,
      message,
      entityType: "ticket",
      entityId: ticket.id,
      // Só o que identifica a OS. Sem token, sem e-mail, sem nome.
      metadata: { protocol: os, code: ticket.code },
      dedupKey: `${type}:${ticket.id}:${ocorrencia}:${userId}`,
    })),
  );
  return { recipients: equipe.length, created };
}

/**
 * Igual a `notifyTicketTeam`, mas NUNCA lança. É o que os fluxos de negócio
 * chamam: a notificação é efeito colateral, e uma falha dela não pode desfazer
 * a criação da OS, a triagem nem a decisão do aprovador — vira um registro no
 * log e a vida segue.
 */
export async function notifyTicketTeamSafe(
  ticketId: string,
  event: TicketNotificationEvent,
  options: { excludeUserId?: string | null } = {},
): Promise<TicketNotifyResult | null> {
  try {
    return await notifyTicketTeam(ticketId, event, options);
  } catch (error) {
    await logWarn({
      scope: "tickets-notificacoes",
      action: "falha-notificar-equipe",
      message: "Não foi possível gravar a notificação do chamado.",
      error,
      metadata: { ticketId, kind: event.kind },
    }).catch(() => undefined);
    return null;
  }
}
