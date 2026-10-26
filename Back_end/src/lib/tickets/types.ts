/**
 * Tipos e rótulos do módulo de Tickets (helpdesk).
 * O DTO espelha o model Ticket com datas em ISO (seguro para serializar à UI).
 */

import type {
  Priority,
  TicketStatus,
  TaskStatus,
  TicketTriageState,
  TicketWorkKind,
  TicketBillingKind,
  TicketProjectLinkState,
  ProjectPlanStageCode,
  TicketClosureReason,
} from "@prisma/client";
import type { TicketQueueBlockDTO } from "./queue-repository";
import type { TicketClosureCycleDTO } from "./closure-repository";

export type { TicketQueueBlockDTO, TicketClosureCycleDTO };

export type {
  Priority,
  TicketStatus,
  TicketTriageState,
  TicketWorkKind,
  TicketBillingKind,
  TicketProjectLinkState,
};

/** Rótulos da faturabilidade — o motivo importa tanto quanto o sim/não. */
export const BILLING_KIND_LABELS: Record<TicketBillingKind, string> = {
  PENDING: "A definir",
  BILLABLE: "Faturável",
  NON_BILLABLE_PROJECT: "Não faturável (correção do Beta)",
  NON_BILLABLE_WARRANTY: "Não faturável (garantia)",
  NON_BILLABLE_OTHER: "Não faturável",
};

export const WORK_KIND_LABELS: Record<TicketWorkKind, string> = {
  BUG: "Bug",
  IMPROVEMENT: "Melhoria",
};

/** Rótulos do eixo COMERCIAL do chamado (≠ TicketStatus, que é o técnico). */
export const TRIAGE_STATE_LABELS: Record<TicketTriageState, string> = {
  PENDING_TRIAGE: "Aguardando triagem",
  READY: "Execução liberada",
  AWAITING_CLIENT_APPROVAL: "Aguardando aprovação do solicitante",
  APPROVED: "Aprovado pelo solicitante",
  REJECTED: "Recusado pelo solicitante",
  DEFERRED: "Adiado pelo aprovador",
};

export const TICKET_STATUSES: TicketStatus[] = [
  "OPEN",
  "IN_QUEUE",
  "IN_PROGRESS",
  "WAITING",
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: "Aberto",
  IN_QUEUE: "Em andamento",
  IN_PROGRESS: "Em atendimento",
  WAITING: "Aguardando",
  // 2D: RESOLVED é "execução concluída, aguardando o solicitante"; CLOSED só
  // pelo fluxo de encerramento (aceite, prazo vencido ou decisão do gestor).
  RESOLVED: "Aguardando confirmação",
  CLOSED: "Encerrado",
  CANCELLED: "Cancelado",
};

/** Status que tiram o chamado da fila ativa. */
export const TICKET_INACTIVE_STATUSES: TicketStatus[] = ["CLOSED", "CANCELLED"];

/**
 * Quando a execução fica liberada (`READY` / `APPROVED`), o status técnico
 * sai de Aberto para Em andamento. Não regride se já estiver em atendimento
 * ou depois.
 */
export function patchStatusWhenExecutionReleased(
  current: TicketStatus,
): { status: "IN_QUEUE" } | null {
  return current === "OPEN" ? { status: "IN_QUEUE" } : null;
}

/** Status técnicos que o Play HUMAN promove para Em atendimento. */
export const TICKET_STATUSES_BEFORE_ATTENDANCE: TicketStatus[] = [
  "OPEN",
  "IN_QUEUE",
];

/** Classes Tailwind do "pill" de status (badge). */
export const TICKET_STATUS_STYLES: Record<TicketStatus, string> = {
  OPEN: "bg-sky-500/15 text-sky-300",
  IN_QUEUE: "bg-cyan-500/15 text-cyan-300",
  IN_PROGRESS: "bg-amber-500/15 text-amber-300",
  WAITING: "bg-violet-500/15 text-violet-300",
  RESOLVED: "bg-emerald-500/15 text-emerald-300",
  CLOSED: "bg-white/10 text-navy-100/50",
  CANCELLED: "bg-red-500/15 text-red-300",
};

/** Classes Tailwind do "pill" de prioridade. */
export const PRIORITY_STYLES: Record<Priority, string> = {
  LOW: "bg-white/10 text-navy-100/50",
  MEDIUM: "bg-sky-500/15 text-sky-300",
  HIGH: "bg-orange-500/15 text-orange-300",
  URGENT: "bg-red-500/15 text-red-300",
};

export interface TicketDTO {
  id: string;
  space: string;
  number: number;
  code: string;
  type: string;
  category: string | null;
  subject: string | null;
  description: string | null;
  requesterName: string;
  requesterEmail: string;
  requesterPhone: string | null;
  /** Cliente resolvido no servidor. Nunca aceito diretamente do portal. */
  clientId?: string | null;
  priority: Priority;
  priorityRequested: Priority | null;
  desiredDate: string | null; // ISO
  cep: string | null;
  address: string | null;
  addressNumber: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  consent: boolean;
  consentAt: string | null; // ISO
  status: TicketStatus;
  internalNotes: string | null;
  source: string;
  /** Task 1ª / principal criada automaticamente (ou via "Criar tarefa" pro
   *  legado). Null = chamado legado ainda sem tarefa. Trabalho adicional
   *  gera outras Tasks com o mesmo `ticketId` — ver `tasks` no detalhe. */
  taskId: string | null;
  createdAt: string; // ISO
  updatedAt: string; // ISO

  // ---- Triagem (Fase B) ----
  /** Eixo COMERCIAL — separado de `status` (andamento técnico). É ele que
   *  libera ou trava a execução da Task vinculada. */
  triageState: TicketTriageState;
  triageDueAt: string | null; // ISO — prazo congelado na abertura
  triagedAt: string | null; // ISO
  /** Explicação técnica que VAI ao solicitante (≠ internalNotes). */
  technicalAnalysis: string | null;
  estimatedMinutes: number | null;
  /** Valor/hora congelado na triagem. Mudar a taxa não repreça este chamado. */
  hourlyRateCentsSnapshot: number | null;
  /** SNAPSHOT da triagem — fica gravado mesmo se o chamado deixar de ser
   *  faturável. Para "quanto é devido hoje", use `billableAmountCents`. */
  estimatedAmountCents: number | null;
  /** Valor devido hoje: só existe com `billingKind = BILLABLE`. */
  billableAmountCents: number | null;
  /** `null` = ainda não classificado — nunca "cortesia por omissão". */
  billable: boolean | null;
  billingReason: string | null;
  exposureAtTriageCents: number | null;
  exposureLimitCentsSnapshot: number | null;
  requiresClientApproval: boolean;
  clientDecisionAt: string | null; // ISO
  /** Motivo da recusa ou do adiamento — obrigatório em ambas. */
  decisionReason: string | null;
  /** Adiamento: a partir de quando o atendimento fica autorizado (ISO). */
  deferredUntil: string | null;
  /** E-mail do aprovador que decidiu — distingue principal de secundário. */
  decidedByApproverEmail: string | null;
  /** Quando o pedido foi encaminhado ao 2º aprovador (ISO), se foi. */
  approvalEscalatedAt: string | null;
  /** Texto livre informado no formulário público — nunca um vínculo real. */
  projectReference: string | null;

  // ---- Vínculo com projeto (Fase C1) ----
  /** Projeto REAL, resolvido pelo responsável. Nunca vem do público. */
  projectPlanId: string | null;
  /** Projeto INDICADO pelo solicitante no portal — só pedido, não vínculo. */
  requestedProjectPlanId: string | null;
  projectLinkState: TicketProjectLinkState;
  projectLinkRequestedAt: string | null; // ISO
  projectLinkDecisionAt: string | null; // ISO
  projectLinkReason: string | null;
  /** Etapa CONGELADA no vínculo — decide reserva do Beta × garantia. */
  projectStageCodeAtLink: ProjectPlanStageCode | null;
  /** BUG × MELHORIA — decisão interna. */
  workKind: TicketWorkKind | null;
  /** Faturabilidade COM motivo; `billable` é só a projeção booleana. */
  billingKind: TicketBillingKind;
  /** Marcador de excedente da reserva do Beta — nunca uma cobrança. */
  complementaryHoursRequired: boolean;

  // ---- Encerramento (2D) ----
  /** Quando o chamado foi fechado (ISO) — só com `status = CLOSED`. */
  closedAt: string | null;
  closureReason: TicketClosureReason | null;
}

/** Resumo leve da Task vinculada — só o que a "Tarefa vinculada" do detalhe
 *  do chamado mostra. Nunca reaproveita o TaskDTO inteiro (checklist,
 *  dependências, papéis…) — overkill pra esse cartão. */
export interface TicketTaskSummaryDTO {
  id: string;
  title: string;
  status: TaskStatus;
  assigneeName: string | null;
  trackedSeconds: number;
}

/** Detalhe completo do chamado — só `getTicket` (1 registro) monta o
 *  resumo da tarefa vinculada; `listTickets` fica só com `taskId` (barato,
 *  sem N+1 pra até 300 linhas). */
/**
 * Um anexo como a TELA o vê.
 *
 * `filePath` NÃO está aqui de propósito: o caminho físico é detalhe do
 * volume, e mandá-lo ao navegador daria um mapa do disco a quem abrir o
 * DevTools. A tela endereça o anexo pelo `id`, e a rota resolve o resto.
 */
export interface TicketAttachmentDTO {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  /** A tela pode desenhar (imagem raster) ou só oferecer download. */
  canPreview: boolean;
}

export interface TicketDetailDTO extends TicketDTO {
  client?: { id: string; companyName: string } | null;
  /** Task principal (`Ticket.taskId`) — compatível com a UI antiga. */
  task: TicketTaskSummaryDTO | null;
  /** Todas as Tasks vinculadas (`Task.ticketId`), mais recentes por último. */
  tasks: TicketTaskSummaryDTO[];
  /** Fila e SLA de início (2C, etapa 6) — posição, classe, prazo e o
   *  relógio de 8 estados. Nunca inventa data: `slaStartDueAt` nulo quando
   *  não há SLA (legado ou calendário indisponível). */
  queueBlock: TicketQueueBlockDTO;
  /** Projeto que ESTE chamado originou — não é vínculo de correção. */
  originatedProject: { id: string; name: string } | null;
  /** Projeto vinculado com garantia vigente agora — só contexto para a
   *  triagem; a cobertura continua sendo decisão humana. */
  projectWarranty: {
    projectPlanId: string;
    projectName: string;
    startAt: string;
    endAt: string;
    days: number;
  } | null;
  /** Evidências enviadas na abertura. Vazio quando não houve. */
  attachments: TicketAttachmentDTO[];
  /**
   * Como foi o aviso de abertura à equipe. `null` = nenhuma tentativa
   * registrada (chamado anterior a este registro existir).
   */
  openingEmail: TicketOpeningEmailDTO | null;
  /** Ciclos de encerramento (2D), do mais antigo ao mais recente. */
  closureCycles: TicketClosureCycleDTO[];
}

/** Desfecho do e-mail de abertura — sem destinatário, sem erro cru. */
export interface TicketOpeningEmailDTO {
  status: "PENDING" | "SENT" | "FAILED" | "SKIPPED";
  attempts: number;
  /** Categoria acionável da última falha, escrita para quem opera. */
  lastError: string | null;
  sentAt: string | null; // ISO
  attemptedAt: string | null; // ISO
}

export interface TicketListFilters {
  status?: TicketStatus;
  q?: string;
}

export interface TicketStats {
  total: number;
  open: number; // OPEN
  active: number; // OPEN + IN_QUEUE + IN_PROGRESS + WAITING
  resolved: number; // RESOLVED + CLOSED
}

/** Resultado da criação pública (o que volta para a página de sucesso). */
export interface TicketCreatedDTO {
  id: string;
  code: string;
  number: number;
  /** Protocolo/OS mostrado ao solicitante ("OS-2026-000123"). Cai no `code`
   *  em ticket anterior ao backfill — ver `tickets/protocol.ts`. */
  protocol: string;
}
