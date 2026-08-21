/**
 * Tipos e rótulos do módulo de Tickets (helpdesk).
 * O DTO espelha o model Ticket com datas em ISO (seguro para serializar à UI).
 */

import type { Priority, TicketStatus, TaskStatus } from "@prisma/client";

export type { Priority, TicketStatus };

export const TICKET_STATUSES: TicketStatus[] = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING",
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: "Aberto",
  IN_PROGRESS: "Em atendimento",
  WAITING: "Aguardando",
  RESOLVED: "Resolvido",
  CLOSED: "Fechado",
  CANCELLED: "Cancelado",
};

/** Status que tiram o chamado da fila ativa. */
export const TICKET_INACTIVE_STATUSES: TicketStatus[] = ["CLOSED", "CANCELLED"];

/** Classes Tailwind do "pill" de status (badge). */
export const TICKET_STATUS_STYLES: Record<TicketStatus, string> = {
  OPEN: "bg-sky-500/15 text-sky-300",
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
  /** Task 1:1 criada automaticamente (ou via "Criar tarefa" pro legado) —
   *  null = chamado legado ainda sem tarefa vinculada. */
  taskId: string | null;
  createdAt: string; // ISO
  updatedAt: string; // ISO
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
export interface TicketDetailDTO extends TicketDTO {
  task: TicketTaskSummaryDTO | null;
}

export interface TicketListFilters {
  status?: TicketStatus;
  q?: string;
}

export interface TicketStats {
  total: number;
  open: number; // OPEN
  active: number; // OPEN + IN_PROGRESS + WAITING
  resolved: number; // RESOLVED + CLOSED
}

/** Resultado da criação pública (o que volta para a página de sucesso). */
export interface TicketCreatedDTO {
  id: string;
  code: string;
  number: number;
}
