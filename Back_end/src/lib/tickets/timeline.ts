/**
 * Histórico (timeline) do chamado — montado em LEITURA, sem tabela própria.
 *
 * Fontes, todas já gravadas por outros fluxos: trilha comercial
 * (`CommercialFlowEvent.ticketId`), colunas do Ticket, ciclos de encerramento
 * (`TicketClosureCycle`), Tasks vinculadas, apontamentos HUMANOS
 * (`TaskTimeEntry`), avisos ao solicitante (`TicketEmailDelivery`), fila de
 * e-mails (`EmailDeliveryQueue`) e linhas de fechamento (`BillingLine`).
 *
 * Regras que este módulo garante (e os testes travam):
 *  - nenhum `metadata` cru sai daqui: cada tipo de evento lê só as chaves
 *    listadas abaixo, e o resto é ignorado;
 *  - valor em dinheiro só entra com `canSeeFinance`;
 *  - a projeção do solicitante (`toRequesterTimeline`) leva só itens
 *    `REQUESTER_VISIBLE`, sem autor, sem detalhes internos, sem custo, sem
 *    justificativa interna;
 *  - dado antigo que não existe não é inventado: sem fonte, sem item.
 */

import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import {
  BILLING_KIND_LABEL,
  RUN_STATUS_LABEL,
} from "@backend/lib/faturamento-horas/labels";
import { CLOSURE_REASON_LABELS } from "./closure";
import { clientLinkEventTitle } from "./client-link";

export type TimelineCategory =
  | "STATUS"
  | "TRIAGE"
  | "SLA"
  | "TASK"
  | "APPROVAL"
  | "COMMUNICATION"
  | "FINANCE"
  | "CLOSURE"
  | "FEEDBACK"
  | "SYSTEM";

export type TimelineVisibility = "INTERNAL" | "REQUESTER_VISIBLE";

export type TimelineSource =
  | "EVENT"
  | "TICKET"
  | "CLOSURE_CYCLE"
  | "TASK"
  | "TIME_ENTRY"
  | "EMAIL"
  | "BILLING";

/** Linha de detalhe já tipada — a UI formata pelo `kind`, nunca por chave. */
export interface TimelineDetail {
  label: string;
  value: string | number;
  kind: "text" | "datetime" | "money" | "seconds";
}

export interface TicketTimelineItem {
  id: string;
  occurredAt: string;
  type: string;
  category: TimelineCategory;
  title: string;
  description: string | null;
  actor: string | null;
  visibility: TimelineVisibility;
  source: TimelineSource;
  details: TimelineDetail[];
}

/** Item interno + o que o solicitante pode ver dele (quando visível). */
interface TimelineDraft extends TicketTimelineItem {
  requester?: {
    title?: string;
    description: string | null;
    details: TimelineDetail[];
  };
}

// ---------------------------------------------------------------- entradas

export interface TimelineTicketInput {
  id: string;
  createdAt: Date;
  requesterName: string;
  source: string;
  triagedAt: Date | null;
  triagedById: string | null;
  priority: string;
  billingKind: string;
  billingDecisionAt: Date | null;
  billingDecisionById: string | null;
  billingReason: string | null;
  hourlyRateCentsSnapshot: number | null;
  estimatedAmountCents: number | null;
  closedAt: Date | null;
  closureReason: string | null;
}

export interface TimelineEventInput {
  id: string;
  type: string;
  message: string;
  metadata: unknown;
  createdAt: Date;
  createdById: string | null;
}

export interface TimelineCycleInput {
  id: string;
  cycle: number;
  status: string;
  requestedAt: Date;
  requestedById: string | null;
  deliveredAt: Date | null;
  deadlineAt: Date | null;
  respondedAt: Date | null;
  contestReason: string | null;
  reopenSlaDueAt: Date | null;
  managerDecision: string | null;
  managerDecisionAt: Date | null;
  managerDecisionById: string | null;
  managerJustification: string | null;
  closedAt: Date | null;
  closureReason: string | null;
  feedbackRating: number | null;
  feedbackComment: string | null;
  feedbackAt: Date | null;
}

export interface TimelineTaskInput {
  id: string;
  title: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  assigneeName: string | null;
}

export interface TimelineTimeEntryInput {
  taskId: string;
  performedById: string | null;
  seconds: number;
  startedAt: Date;
  endedAt: Date;
}

export interface TimelineTicketEmailInput {
  id: string;
  kind: string;
  status: string;
  sentAt: Date | null;
  attemptedAt: Date | null;
  createdAt: Date;
}

export interface TimelineQueuedEmailInput {
  id: string;
  eventKey: string;
  eventLabel: string;
  status: string;
  sentAt: Date | null;
  createdAt: Date;
}

export interface TimelineBillingRunInput {
  runId: string;
  status: string;
  createdAt: Date;
  finalizedAt: Date | null;
  invoicedAt: Date | null;
  cancelledAt: Date | null;
  billableSeconds: number;
  nonBillableSeconds: number;
  amountCents: number;
  /** Linhas liberadas por cancelamento — histórico, não cobrança. */
  released: boolean;
}

export interface TimelineSources {
  ticket: TimelineTicketInput;
  events: TimelineEventInput[];
  cycles: TimelineCycleInput[];
  tasks: TimelineTaskInput[];
  timeEntries: TimelineTimeEntryInput[];
  ticketEmails: TimelineTicketEmailInput[];
  queuedEmails: TimelineQueuedEmailInput[];
  /** `null` quando quem lê não tem Financeiro/read — nada é carregado. */
  billingRuns: TimelineBillingRunInput[] | null;
  /** id → nome, carregado em lote. */
  userNames: Map<string, string>;
  canSeeFinance: boolean;
  /** Fuso para agrupar apontamentos por dia. */
  timeZone: string;
}

// ------------------------------------------------------------ utilitários

/** Teto de itens de apontamento por chamado — histórico, não planilha. */
export const MAX_TIME_BUCKETS = 120;

/**
 * Transições de encerramento que o ciclo (`TicketClosureCycle`) já registra
 * com data e motivo, na MESMA transação do evento: vêm do ciclo, e o evento
 * equivalente é ignorado para não duplicar.
 */
const CYCLE_DERIVED_EVENTS = new Set([
  "ticket.closure_confirmation_requested",
  "ticket.requester_accepted",
  "ticket.requester_contested",
  "ticket.manager_decision",
  "ticket.auto_closed",
  "ticket.feedback_received",
]);

function metaRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function metaString(meta: Record<string, unknown>, key: string): string | null {
  const v = meta[key];
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function metaNumber(meta: Record<string, unknown>, key: string): number | null {
  const v = meta[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function validIso(value: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function priorityLabel(p: string | null): string | null {
  if (!p) return null;
  return (PRIORITY_LABELS as Record<string, string>)[p] ?? p;
}

function closureReasonLabel(r: string | null): string | null {
  if (!r) return null;
  return (CLOSURE_REASON_LABELS as Record<string, string>)[r] ?? null;
}

function nameOf(names: Map<string, string>, id: string | null): string | null {
  if (!id) return null;
  return names.get(id) ?? null;
}

/** Dia local (YYYY-MM-DD) no fuso informado. */
export function localDayKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export interface TimeBucket {
  taskId: string;
  performedById: string | null;
  day: string;
  seconds: number;
  entries: number;
  lastEndedAt: Date;
}

/**
 * Agrupa apontamentos HUMANOS por Task × executor × dia local. O histórico
 * mostra "trabalhou 2h10 na tarefa X em 12/09", não cada sessão do cronômetro.
 */
export function aggregateTimeEntries(
  entries: TimelineTimeEntryInput[],
  timeZone: string,
): TimeBucket[] {
  const map = new Map<string, TimeBucket>();
  for (const e of entries) {
    if (e.seconds <= 0) continue;
    const day = localDayKey(e.startedAt, timeZone);
    const key = `${e.taskId}|${e.performedById ?? ""}|${day}`;
    const cur = map.get(key);
    if (cur) {
      cur.seconds += e.seconds;
      cur.entries += 1;
      if (e.endedAt > cur.lastEndedAt) cur.lastEndedAt = e.endedAt;
    } else {
      map.set(key, {
        taskId: e.taskId,
        performedById: e.performedById,
        day,
        seconds: e.seconds,
        entries: 1,
        lastEndedAt: e.endedAt,
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => a.lastEndedAt.getTime() - b.lastEndedAt.getTime(),
  );
}

// ---------------------------------------------------- eventos da trilha

const TICKET_EMAIL_LABEL: Record<
  string,
  { title: string; requesterVisible: boolean }
> = {
  OPENING: {
    title: "Aviso de abertura enviado à equipe",
    requesterVisible: false,
  },
  QUEUE_ENTERED: { title: "Aviso de entrada na fila", requesterVisible: true },
  EXECUTION_STARTED: {
    title: "Aviso de início do atendimento",
    requesterVisible: true,
  },
};

const TICKET_EMAIL_STATUS: Record<string, string> = {
  PENDING: "Pendente",
  SENT: "Enviado",
  FAILED: "Falhou",
  SKIPPED: "Não enviado",
};

export const QUEUE_STATUS: Record<string, string> = {
  WAITING: "Aguardando horário de envio",
  PROCESSING: "Enviando",
  SENT: "Enviado",
  FAILED: "Falhou",
  CANCELLED: "Cancelado",
};

const COMMUNICATION_OUTCOME: Record<string, string> = {
  SENT: "Enviada",
  QUEUED: "Agendada para o horário comercial",
  FAILED: "Falhou — nova tentativa automática",
  SKIPPED: "Não enviada",
};

const SLA_CLASS_LABEL: Record<string, string> = {
  URGENT: "Urgente",
  STANDARD: "Padrão",
};

function eventDraft(
  e: TimelineEventInput,
  names: Map<string, string>,
  canSeeFinance: boolean,
): TimelineDraft | null {
  if (CYCLE_DERIVED_EVENTS.has(e.type)) return null;
  const meta = metaRecord(e.metadata);
  const base = {
    id: `event:${e.id}`,
    occurredAt: e.createdAt.toISOString(),
    type: e.type,
    actor: nameOf(names, e.createdById),
    source: "EVENT" as const,
  };

  switch (e.type) {
    case "ticket.created":
      return {
        ...base,
        category: "STATUS",
        title: "Chamado aberto",
        description:
          metaString(meta, "source") === "public"
            ? "Aberto pelo formulário público."
            : null,
        visibility: "REQUESTER_VISIBLE",
        details: [],
        requester: { description: null, details: [] },
      };
    case "ticket.triaged": {
      const details: TimelineDetail[] = [];
      const minutes = metaNumber(meta, "estimatedMinutes");
      if (minutes !== null)
        details.push({
          label: "Estimativa",
          value: minutes * 60,
          kind: "seconds",
        });
      const amount = metaNumber(meta, "estimatedAmountCents");
      if (canSeeFinance && amount !== null)
        details.push({ label: "Valor estimado", value: amount, kind: "money" });
      return {
        ...base,
        category: "TRIAGE",
        title: "Triagem concluída",
        description: null,
        visibility: "REQUESTER_VISIBLE",
        details,
        requester: {
          description: "Sua solicitação foi analisada pela equipe.",
          details: [],
        },
      };
    }
    case "ticket.approval_requested":
      return {
        ...base,
        category: "APPROVAL",
        title: "Aprovação solicitada",
        description: null,
        visibility: "REQUESTER_VISIBLE",
        details: [],
        requester: {
          description: "Aguardando autorização para execução.",
          details: [],
        },
      };
    case "ticket.client_approved":
    case "ticket.client_rejected":
    case "ticket.client_deferred": {
      const title =
        e.type === "ticket.client_approved"
          ? "Execução aprovada"
          : e.type === "ticket.client_rejected"
            ? "Execução recusada"
            : "Execução adiada";
      const deferred = validIso(metaString(meta, "deferredUntil"));
      const publicDetails: TimelineDetail[] = deferred
        ? [{ label: "Adiado até", value: deferred, kind: "datetime" }]
        : [];
      const reason = metaString(meta, "reason");
      return {
        ...base,
        actor: "Aprovador",
        category: "APPROVAL",
        title,
        description: null,
        visibility: "REQUESTER_VISIBLE",
        details: [
          ...publicDetails,
          ...(reason
            ? [{ label: "Motivo", value: reason, kind: "text" as const }]
            : []),
        ],
        requester: { description: null, details: publicDetails },
      };
    }
    case "ticket.approval_escalated":
      return {
        ...base,
        category: "APPROVAL",
        title: "Aprovação encaminhada ao segundo aprovador",
        description: "O aprovador principal não respondeu no prazo.",
        visibility: "INTERNAL",
        details: [],
      };
    case "ticket.approval_superseded": {
      const amount = metaNumber(meta, "estimatedAmountCents");
      return {
        ...base,
        category: "APPROVAL",
        title: "Pedido de aprovação superado",
        description:
          "A cobrança deixou de valer após a classificação do vínculo com o projeto.",
        visibility: "INTERNAL",
        details:
          canSeeFinance && amount !== null
            ? [
                {
                  label: "Valor que deixou de valer",
                  value: amount,
                  kind: "money",
                },
              ]
            : [],
      };
    }
    case "ticket.project_link_decided": {
      const decision = metaString(meta, "decision");
      return {
        ...base,
        category: "TRIAGE",
        title:
          decision === "APPROVE"
            ? "Vínculo com projeto aprovado"
            : decision === "REJECT"
              ? "Vínculo com projeto rejeitado"
              : "Vínculo com projeto decidido",
        description: null,
        visibility: "INTERNAL",
        details: [],
      };
    }
    case "ticket.queue_entered": {
      const due = validIso(metaString(meta, "slaStartDueAt"));
      const cls = metaString(meta, "slaClass");
      const details: TimelineDetail[] = [];
      if (cls)
        details.push({
          label: "Classe",
          value: SLA_CLASS_LABEL[cls] ?? cls,
          kind: "text",
        });
      if (due)
        details.push({
          label: "Prazo para início",
          value: due,
          kind: "datetime",
        });
      return {
        ...base,
        category: "SLA",
        title: "Entrou na fila de atendimento",
        description: null,
        visibility: "REQUESTER_VISIBLE",
        details,
        requester: { description: null, details },
      };
    }
    case "ticket.queue_sla_unavailable":
      return {
        ...base,
        category: "SLA",
        title: "Entrou na fila sem prazo de início",
        description: "O calendário da empresa não tinha dia útil alcançável.",
        visibility: "INTERNAL",
        details: [],
      };
    case "ticket.priority_changed": {
      const from = priorityLabel(metaString(meta, "from"));
      const to = priorityLabel(metaString(meta, "to"));
      const reason = metaString(meta, "reason");
      const due = validIso(metaString(meta, "slaStartDueAt"));
      const details: TimelineDetail[] = [];
      if (reason)
        details.push({ label: "Motivo", value: reason, kind: "text" });
      if (due)
        details.push({
          label: "Novo prazo para início",
          value: due,
          kind: "datetime",
        });
      return {
        ...base,
        category: "TRIAGE",
        title: "Prioridade alterada",
        description: from && to ? `${from} → ${to}` : null,
        visibility: "INTERNAL",
        details,
      };
    }
    case "ticket.execution_completed":
      return {
        ...base,
        category: "TASK",
        title: "Execução concluída",
        description: "Parecer técnico registrado.",
        visibility: "INTERNAL",
        details: [],
      };
    case "ticket.closure_superseded":
      return {
        ...base,
        category: "CLOSURE",
        title: "Pedido de confirmação substituído",
        description:
          "A equipe reabriu o chamado antes da resposta do solicitante.",
        visibility: "INTERNAL",
        details: [],
      };
    case "ticket.reopened": {
      const byContest = metaString(meta, "source") === "REQUESTER_CONTESTATION";
      const due = validIso(metaString(meta, "reopenSlaDueAt"));
      const details: TimelineDetail[] = due
        ? [{ label: "Novo prazo de parecer", value: due, kind: "datetime" }]
        : [];
      return {
        ...base,
        actor: byContest ? null : base.actor,
        category: "STATUS",
        title: byContest
          ? "Chamado reaberto por contestação"
          : "Chamado reaberto pela equipe",
        description: null,
        visibility: "REQUESTER_VISIBLE",
        details,
        requester: { title: "Chamado reaberto", description: null, details },
      };
    }
    case "ticket.closed": {
      const reason = closureReasonLabel(metaString(meta, "closureReason"));
      return {
        ...base,
        category: "STATUS",
        title: "Chamado encerrado",
        description: reason,
        visibility: "REQUESTER_VISIBLE",
        details: [],
        requester: { description: reason, details: [] },
      };
    }
    case "ticket.communication_sent": {
      const template = metaString(meta, "templateLabel");
      const outcome = metaString(meta, "outcome");
      return {
        ...base,
        category: "COMMUNICATION",
        title: "Mensagem enviada ao solicitante",
        description: template ? `Modelo: ${template}` : null,
        visibility: "REQUESTER_VISIBLE",
        details: outcome
          ? [
              {
                label: "Entrega",
                value: COMMUNICATION_OUTCOME[outcome] ?? outcome,
                kind: "text",
              },
            ]
          : [],
        requester: {
          title: "Mensagem da equipe",
          description: null,
          details: [],
        },
      };
    }
    case "ticket.client_linked":
      return {
        ...base,
        category: "TRIAGE",
        title: clientLinkEventTitle(
          metaString(meta, "fromClientId"),
          metaString(meta, "toClientId"),
        ),
        description:
          metaString(meta, "origin") === "triage"
            ? "Definido na triagem."
            : null,
        visibility: "INTERNAL",
        details: [],
      };
    default:
      // Tipo sem tradução: aparece só para a equipe, com a mensagem da
      // trilha (que já nasce sem PII) e nenhum metadata.
      return {
        ...base,
        category: "SYSTEM",
        title: "Registro do sistema",
        description: e.message.slice(0, 300),
        visibility: "INTERNAL",
        details: [],
      };
  }
}

// ------------------------------------------------------- ciclos (2D)

function cycleDrafts(
  c: TimelineCycleInput,
  names: Map<string, string>,
): TimelineDraft[] {
  const out: TimelineDraft[] = [];
  const tag = `ciclo ${c.cycle}`;
  const deadline: TimelineDetail[] = c.deadlineAt
    ? [
        {
          label: "Prazo para resposta",
          value: c.deadlineAt.toISOString(),
          kind: "datetime",
        },
      ]
    : [];

  out.push({
    id: `cycle:${c.id}:requested`,
    occurredAt: c.requestedAt.toISOString(),
    type: "closure.requested",
    category: "CLOSURE",
    title: "Confirmação da solução solicitada",
    description: `Parecer enviado ao solicitante (${tag}).`,
    actor: nameOf(names, c.requestedById),
    visibility: "REQUESTER_VISIBLE",
    source: "CLOSURE_CYCLE",
    details: deadline,
    requester: {
      description: "A equipe concluiu o atendimento e pediu sua confirmação.",
      details: deadline,
    },
  });

  if (c.deliveredAt) {
    out.push({
      id: `cycle:${c.id}:delivered`,
      occurredAt: c.deliveredAt.toISOString(),
      type: "closure.email_delivered",
      category: "COMMUNICATION",
      title: "E-mail de confirmação entregue",
      description: `Enviado ao solicitante (${tag}).`,
      actor: null,
      visibility: "INTERNAL",
      source: "CLOSURE_CYCLE",
      details: [],
    });
  }

  if (c.respondedAt && c.status === "ACCEPTED") {
    out.push({
      id: `cycle:${c.id}:accepted`,
      occurredAt: c.respondedAt.toISOString(),
      type: "closure.accepted",
      category: "CLOSURE",
      title: "Solicitante confirmou a solução",
      description: null,
      actor: "Solicitante",
      visibility: "REQUESTER_VISIBLE",
      source: "CLOSURE_CYCLE",
      details: [],
      requester: {
        title: "Você confirmou a solução",
        description: null,
        details: [],
      },
    });
  }

  // A contestação permanece CONTESTED mesmo depois da decisão do gestor;
  // `contestReason` é o que prova que houve contestação.
  if (c.respondedAt && c.contestReason !== null) {
    const reason: TimelineDetail[] = [
      { label: "Motivo", value: c.contestReason, kind: "text" },
    ];
    out.push({
      id: `cycle:${c.id}:contested`,
      occurredAt: c.respondedAt.toISOString(),
      type: "closure.contested",
      category: "CLOSURE",
      title: "Solicitante contestou a solução",
      description: null,
      actor: "Solicitante",
      visibility: "REQUESTER_VISIBLE",
      source: "CLOSURE_CYCLE",
      details: reason,
      requester: {
        title: "Você contestou a solução",
        description: null,
        details: reason,
      },
    });
    out.push({
      id: `cycle:${c.id}:reopen-sla`,
      occurredAt: c.respondedAt.toISOString(),
      type: "sla.reopen",
      category: "SLA",
      title: "SLA de reabertura iniciado",
      description: c.reopenSlaDueAt
        ? null
        : "Prazo não calculado: calendário indisponível.",
      actor: null,
      visibility: "INTERNAL",
      source: "CLOSURE_CYCLE",
      details: c.reopenSlaDueAt
        ? [
            {
              label: "Novo parecer até",
              value: c.reopenSlaDueAt.toISOString(),
              kind: "datetime",
            },
          ]
        : [],
    });
  }

  if (c.managerDecisionAt && c.managerDecision) {
    out.push({
      id: `cycle:${c.id}:manager`,
      occurredAt: c.managerDecisionAt.toISOString(),
      type: "closure.manager_decision",
      category: "CLOSURE",
      title:
        c.managerDecision === "CLOSE"
          ? "Gestor encerrou após contestação"
          : "Gestor confirmou a reabertura",
      description: null,
      actor: nameOf(names, c.managerDecisionById),
      visibility: "INTERNAL",
      source: "CLOSURE_CYCLE",
      details: c.managerJustification
        ? [
            {
              label: "Justificativa",
              value: c.managerJustification,
              kind: "text",
            },
          ]
        : [],
    });
  }

  if (c.status === "AUTO_CLOSED" && c.closedAt) {
    out.push({
      id: `cycle:${c.id}:expired`,
      occurredAt: c.closedAt.toISOString(),
      type: "closure.no_response",
      category: "CLOSURE",
      title: "Prazo de resposta expirou sem manifestação",
      description: "Encerrado sem resposta — não conta como aceite.",
      actor: null,
      visibility: "REQUESTER_VISIBLE",
      source: "CLOSURE_CYCLE",
      details: [],
      requester: {
        description: "O prazo para resposta terminou sem manifestação.",
        details: [],
      },
    });
  }

  if (c.feedbackAt && c.feedbackRating !== null) {
    const details: TimelineDetail[] = c.feedbackComment
      ? [{ label: "Comentário", value: c.feedbackComment, kind: "text" }]
      : [];
    out.push({
      id: `cycle:${c.id}:feedback`,
      occurredAt: c.feedbackAt.toISOString(),
      type: "feedback.received",
      category: "FEEDBACK",
      title: `Avaliação recebida: ${c.feedbackRating}/5`,
      description: null,
      actor: "Solicitante",
      visibility: "REQUESTER_VISIBLE",
      source: "CLOSURE_CYCLE",
      details,
      requester: {
        title: `Sua avaliação: ${c.feedbackRating}/5`,
        description: null,
        details,
      },
    });
  }
  return out;
}

// ------------------------------------------------------------ montagem

/** Monta a timeline completa (visão da equipe), ordenada do mais antigo. */
export function buildTicketTimeline(
  src: TimelineSources,
): TicketTimelineItem[] {
  return sortDrafts(buildDrafts(src)).map(toPanelItem);
}

/** Visão do solicitante: só itens visíveis, sem autor nem detalhe interno. */
export function toRequesterTimeline(
  src: TimelineSources,
): TicketTimelineItem[] {
  return sortDrafts(
    buildDrafts({ ...src, canSeeFinance: false, billingRuns: null }),
  )
    .filter((d) => d.visibility === "REQUESTER_VISIBLE")
    .map((d) => ({
      id: d.id,
      occurredAt: d.occurredAt,
      type: d.type,
      category: d.category,
      title: d.requester?.title ?? d.title,
      description: d.requester ? d.requester.description : null,
      actor: null,
      visibility: d.visibility,
      source: d.source,
      details: d.requester?.details ?? [],
    }));
}

function toPanelItem(d: TimelineDraft): TicketTimelineItem {
  return {
    id: d.id,
    occurredAt: d.occurredAt,
    type: d.type,
    category: d.category,
    title: d.title,
    description: d.description,
    actor: d.actor,
    visibility: d.visibility,
    source: d.source,
    details: d.details,
  };
}

function sortDrafts(drafts: TimelineDraft[]): TimelineDraft[] {
  // Empate de instante: ordem de inserção (estável), que segue a causa.
  return drafts
    .map((d, i) => ({ d, i }))
    .sort((a, b) => {
      const t = Date.parse(a.d.occurredAt) - Date.parse(b.d.occurredAt);
      return t !== 0 ? t : a.i - b.i;
    })
    .map((x) => x.d);
}

function buildDrafts(src: TimelineSources): TimelineDraft[] {
  const { ticket, userNames: names, canSeeFinance } = src;
  const drafts: TimelineDraft[] = [];
  const eventTypes = new Set(src.events.map((e) => e.type));

  // Chamados anteriores à trilha: os marcos que o próprio Ticket guarda.
  if (!eventTypes.has("ticket.created")) {
    drafts.push({
      id: `ticket:${ticket.id}:created`,
      occurredAt: ticket.createdAt.toISOString(),
      type: "ticket.created",
      category: "STATUS",
      title: "Chamado aberto",
      description: null,
      actor: null,
      visibility: "REQUESTER_VISIBLE",
      source: "TICKET",
      details: [],
      requester: { description: null, details: [] },
    });
  }
  if (ticket.triagedAt && !eventTypes.has("ticket.triaged")) {
    drafts.push({
      id: `ticket:${ticket.id}:triaged`,
      occurredAt: ticket.triagedAt.toISOString(),
      type: "ticket.triaged",
      category: "TRIAGE",
      title: "Triagem concluída",
      description: null,
      actor: nameOf(names, ticket.triagedById),
      visibility: "REQUESTER_VISIBLE",
      source: "TICKET",
      details: [],
      requester: {
        description: "Sua solicitação foi analisada pela equipe.",
        details: [],
      },
    });
  }
  if (ticket.closedAt && !eventTypes.has("ticket.closed")) {
    const reason = closureReasonLabel(ticket.closureReason);
    drafts.push({
      id: `ticket:${ticket.id}:closed`,
      occurredAt: ticket.closedAt.toISOString(),
      type: "ticket.closed",
      category: "STATUS",
      title: "Chamado encerrado",
      description: reason,
      actor: null,
      visibility: "REQUESTER_VISIBLE",
      source: "TICKET",
      details: [],
      requester: { description: reason, details: [] },
    });
  }

  // Classificação de cobrança: decisão interna; valor só com Financeiro.
  if (ticket.billingDecisionAt && ticket.billingKind !== "PENDING") {
    const details: TimelineDetail[] = [];
    if (ticket.billingReason)
      details.push({
        label: "Justificativa",
        value: ticket.billingReason,
        kind: "text",
      });
    if (canSeeFinance && ticket.hourlyRateCentsSnapshot !== null)
      details.push({
        label: "Valor/hora congelado",
        value: ticket.hourlyRateCentsSnapshot,
        kind: "money",
      });
    if (canSeeFinance && ticket.estimatedAmountCents !== null)
      details.push({
        label: "Valor estimado",
        value: ticket.estimatedAmountCents,
        kind: "money",
      });
    drafts.push({
      id: `ticket:${ticket.id}:billing`,
      occurredAt: ticket.billingDecisionAt.toISOString(),
      type: "finance.classified",
      category: "FINANCE",
      title: `Classificado como ${BILLING_KIND_LABEL[ticket.billingKind] ?? ticket.billingKind}`,
      description: null,
      actor: nameOf(names, ticket.billingDecisionById),
      visibility: "INTERNAL",
      source: "TICKET",
      details,
    });
  }

  // A mensagem manual vira um item só: o evento da trilha (autor e modelo)
  // recebe a situação atual da fila, e a linha da fila não se repete.
  const queueStatus = new Map(src.queuedEmails.map((q) => [q.id, q.status]));
  const mergedQueue = new Set<string>();
  for (const e of src.events) {
    const d = eventDraft(e, names, canSeeFinance);
    if (!d) continue;
    const queueId =
      e.type === "ticket.communication_sent"
        ? metaString(metaRecord(e.metadata), "queueId")
        : null;
    const live = queueId ? queueStatus.get(queueId) : undefined;
    if (queueId && live) {
      mergedQueue.add(queueId);
      drafts.push({
        ...d,
        details: [
          ...d.details,
          {
            label: "Situação atual",
            value: QUEUE_STATUS[live] ?? live,
            kind: "text",
          },
        ],
      });
    } else drafts.push(d);
  }

  for (const c of src.cycles) drafts.push(...cycleDrafts(c, names));

  const taskTitle = new Map(src.tasks.map((t) => [t.id, t.title]));
  for (const t of src.tasks) {
    drafts.push({
      id: `task:${t.id}:created`,
      occurredAt: t.createdAt.toISOString(),
      type: "task.created",
      category: "TASK",
      title: "Tarefa criada",
      description: t.title,
      actor: null,
      visibility: "INTERNAL",
      source: "TASK",
      details: t.assigneeName
        ? [{ label: "Responsável", value: t.assigneeName, kind: "text" }]
        : [],
    });
    if (t.startedAt) {
      drafts.push({
        id: `task:${t.id}:started`,
        occurredAt: t.startedAt.toISOString(),
        type: "task.started",
        category: "TASK",
        title: "Atendimento iniciado",
        description: t.title,
        actor: t.assigneeName,
        visibility: "REQUESTER_VISIBLE",
        source: "TASK",
        details: [],
        requester: {
          description: "A equipe começou a trabalhar no seu chamado.",
          details: [],
        },
      });
    }
    if (t.completedAt) {
      drafts.push({
        id: `task:${t.id}:completed`,
        occurredAt: t.completedAt.toISOString(),
        type: "task.completed",
        category: "TASK",
        title: "Tarefa concluída",
        description: t.title,
        actor: t.assigneeName,
        visibility: "INTERNAL",
        source: "TASK",
        details: [],
      });
    }
  }

  const buckets = aggregateTimeEntries(src.timeEntries, src.timeZone).slice(
    -MAX_TIME_BUCKETS,
  );
  for (const b of buckets) {
    drafts.push({
      id: `time:${b.taskId}:${b.performedById ?? "-"}:${b.day}`,
      occurredAt: b.lastEndedAt.toISOString(),
      type: "time.logged",
      category: "TASK",
      title: "Horas registradas",
      description: taskTitle.get(b.taskId) ?? null,
      actor: nameOf(names, b.performedById),
      visibility: "INTERNAL",
      source: "TIME_ENTRY",
      details: [
        { label: "Tempo", value: b.seconds, kind: "seconds" },
        { label: "Sessões", value: b.entries, kind: "text" },
      ],
    });
  }

  for (const m of src.ticketEmails) {
    const meta = TICKET_EMAIL_LABEL[m.kind];
    if (!meta) continue;
    const at = m.sentAt ?? m.attemptedAt ?? m.createdAt;
    const status = TICKET_EMAIL_STATUS[m.status] ?? m.status;
    drafts.push({
      id: `email:${m.id}`,
      occurredAt: at.toISOString(),
      type: `email.${m.kind.toLowerCase()}`,
      category: "COMMUNICATION",
      title: meta.title,
      description: status,
      actor: null,
      visibility:
        meta.requesterVisible && m.status === "SENT"
          ? "REQUESTER_VISIBLE"
          : "INTERNAL",
      source: "EMAIL",
      details: [],
      requester: { description: "E-mail enviado a você.", details: [] },
    });
  }

  for (const q of src.queuedEmails) {
    if (mergedQueue.has(q.id)) continue;
    const at = q.sentAt ?? q.createdAt;
    drafts.push({
      id: `queue:${q.id}`,
      occurredAt: at.toISOString(),
      type: `email.queue`,
      category: "COMMUNICATION",
      title: q.eventLabel,
      description: QUEUE_STATUS[q.status] ?? q.status,
      actor: null,
      visibility: "INTERNAL",
      source: "EMAIL",
      details: [],
    });
  }

  if (canSeeFinance && src.billingRuns) {
    for (const r of src.billingRuns) {
      const details: TimelineDetail[] = [
        {
          label: "Horas faturáveis",
          value: r.billableSeconds,
          kind: "seconds",
        },
      ];
      if (r.nonBillableSeconds > 0)
        details.push({
          label: "Horas não faturáveis",
          value: r.nonBillableSeconds,
          kind: "seconds",
        });
      details.push({ label: "Valor", value: r.amountCents, kind: "money" });
      const statusLabel = RUN_STATUS_LABEL[r.status] ?? r.status;
      drafts.push({
        id: `billing:${r.runId}:included`,
        occurredAt: r.createdAt.toISOString(),
        type: "finance.billing_included",
        category: "FINANCE",
        title: "Horas incluídas em fechamento",
        description: `Fechamento ${statusLabel.toLowerCase()}${r.released ? " — linhas liberadas" : ""}.`,
        actor: null,
        visibility: "INTERNAL",
        source: "BILLING",
        details,
      });
      if (r.finalizedAt)
        drafts.push({
          id: `billing:${r.runId}:finalized`,
          occurredAt: r.finalizedAt.toISOString(),
          type: "finance.billing_finalized",
          category: "FINANCE",
          title: "Fechamento finalizado",
          description: null,
          actor: null,
          visibility: "INTERNAL",
          source: "BILLING",
          details: [],
        });
      if (r.invoicedAt)
        drafts.push({
          id: `billing:${r.runId}:invoiced`,
          occurredAt: r.invoicedAt.toISOString(),
          type: "finance.billing_invoiced",
          category: "FINANCE",
          title: "Horas faturadas",
          description: null,
          actor: null,
          visibility: "INTERNAL",
          source: "BILLING",
          details: [],
        });
      if (r.cancelledAt)
        drafts.push({
          id: `billing:${r.runId}:cancelled`,
          occurredAt: r.cancelledAt.toISOString(),
          type: "finance.billing_cancelled",
          category: "FINANCE",
          title: "Fechamento cancelado",
          description: "As horas voltaram a poder ser faturadas.",
          actor: null,
          visibility: "INTERNAL",
          source: "BILLING",
          details: [],
        });
    }
  }

  return drafts;
}
