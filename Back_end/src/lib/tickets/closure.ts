/**
 * Regras PURAS do encerramento (2D) — prazos, validação de texto e estado dos
 * links. Sem banco: `closure-repository.ts` é quem lê e grava.
 *
 * **Prazos em dias úteis (D1), pelo calendário da empresa.** "48 horas" para
 * o solicitante responder e "24 horas úteis" de SLA na reabertura seguem a
 * MESMA leitura que a fila da 2C já usa para o SLA de início (URGENT = D+1):
 * `addBusinessDays` sobre `CompanyInfo` + `CompanyCalendarException`, com
 * feriados, exceções e fuso. Contar 48 horas de expediente numa janela de
 * 10h/dia dariam 4,8 dias — a ambiguidade que `docs/architecture.md` ("Dois
 * calendários de Tickets") registra e que a 2C evitou de propósito.
 */

import type {
  TicketClosureCycleStatus,
  TicketClosureReason,
  TicketStatus,
} from "@prisma/client";
import { BadRequestError } from "@backend/lib/api";
import {
  addBusinessDays,
  CalendarSearchExhaustedError,
  type BusinessWindow,
  type CalendarException,
} from "./business-calendar";
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from "./approval-decision";

/** Janela para aceitar ou contestar: 2 dias úteis ("48h"), contados da entrega. */
export const CONFIRMATION_WINDOW_BUSINESS_DAYS = 2;
/** SLA da reabertura por contestação: 1 dia útil ("24h úteis"). */
export const REOPEN_SLA_BUSINESS_DAYS = 1;
/** Validade do link de avaliação, contada da emissão (corridos). */
export const FEEDBACK_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_FEEDBACK_COMMENT = 1000;

export const CLOSURE_REASON_LABELS: Record<TicketClosureReason, string> = {
  REQUESTER_ACCEPTED: "Solicitante confirmou",
  NO_REQUESTER_RESPONSE: "Sem resposta no prazo",
  MANAGER_DECISION: "Decisão do gestor",
  CONVERTED_TO_PROJECT: "Convertido em projeto",
};

export const CLOSURE_CYCLE_STATUS_LABELS: Record<
  TicketClosureCycleStatus,
  string
> = {
  AWAITING_REQUESTER: "Aguardando confirmação do solicitante",
  ACCEPTED: "Solicitante confirmou",
  CONTESTED: "Contestação recebida",
  AUTO_CLOSED: "Encerrado sem resposta",
  MANAGER_CLOSED: "Encerrado pelo gestor",
  SUPERSEDED: "Substituído (a equipe reabriu antes da resposta)",
};

/** Um parecer como foi apresentado ao solicitante num ciclo. */
export interface ClosureReportItem {
  taskId: string;
  taskTitle: string;
  completionReport: string;
  assigneeName: string | null;
  /** ISO. */
  completedAt: string | null;
}

export interface TicketCalendar {
  window: BusinessWindow;
  exceptions: CalendarException[];
}

/**
 * `from` + `days` dias úteis. `null` quando o calendário não tem dia útil
 * alcançável — o prazo nunca é inventado (mesma política de
 * `slaStartDueAt`). Outros erros sobem: não são configuração, são defeito.
 */
export function businessDeadline(
  from: Date,
  days: number,
  calendar: TicketCalendar,
): Date | null {
  try {
    return addBusinessDays(from, days, calendar.window, calendar.exceptions);
  } catch (error) {
    if (error instanceof CalendarSearchExhaustedError) return null;
    throw error;
  }
}

/**
 * Texto livre de quem está FORA do painel: sem caracteres de controle (nem
 * CR — nada daqui vira cabeçalho de e-mail), quebras de linha normalizadas.
 * NÃO escapa HTML: guarda o texto como foi escrito e quem exibe escapa
 * (React no painel, `esc` nos e-mails).
 */
export function sanitizeFreeText(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .trim();
}

function boundedText(
  raw: string | null | undefined,
  missingMessage: string,
): string {
  const text = sanitizeFreeText(raw);
  if (text.length < MIN_REASON_LENGTH)
    throw new BadRequestError(missingMessage);
  if (text.length > MAX_REASON_LENGTH) {
    throw new BadRequestError(
      `O texto pode ter no máximo ${MAX_REASON_LENGTH} caracteres.`,
    );
  }
  return text;
}

export function normalizeContestReason(raw: string | null | undefined): string {
  return boundedText(
    raw,
    "Conte o que precisa ser corrigido — é o que permite à equipe agir.",
  );
}

export function normalizeManagerJustification(
  raw: string | null | undefined,
): string {
  return boundedText(
    raw,
    "A justificativa é obrigatória para encerrar pelo gestor.",
  );
}

export function normalizeFeedback(input: {
  rating: number;
  comment?: string | null;
}): { rating: number; comment: string | null } {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw new BadRequestError("A nota deve ser de 1 a 5.");
  }
  const comment = sanitizeFreeText(input.comment);
  if (comment.length > MAX_FEEDBACK_COMMENT) {
    throw new BadRequestError(
      `O comentário pode ter no máximo ${MAX_FEEDBACK_COMMENT} caracteres.`,
    );
  }
  return { rating: input.rating, comment: comment || null };
}

export type ClosureTokenState =
  | "VALID"
  | "NOT_FOUND"
  /** Já aceito ou contestado por este link. */
  | "ANSWERED"
  /** Encerrado por prazo ou pelo gestor antes de uma resposta. */
  | "CLOSED"
  | "EXPIRED"
  /** A equipe reabriu o chamado antes da resposta; o link deixou de valer. */
  | "SUPERSEDED";

/**
 * Estado do link de aceite/contestação. Só `VALID` permite agir; a checagem
 * que DECIDE é o compare-and-swap no repositório — esta função é a leitura
 * para a tela e a primeira barreira.
 */
export function closureTokenState(
  cycle: { status: TicketClosureCycleStatus; deadlineAt: Date | null },
  ticketStatus: TicketStatus,
  now: Date,
): ClosureTokenState {
  switch (cycle.status) {
    case "ACCEPTED":
    case "CONTESTED":
      return "ANSWERED";
    case "AUTO_CLOSED":
    case "MANAGER_CLOSED":
      return "CLOSED";
    case "SUPERSEDED":
      return "SUPERSEDED";
    case "AWAITING_REQUESTER":
      break;
  }
  if (ticketStatus !== "RESOLVED") return "SUPERSEDED";
  if (cycle.deadlineAt && cycle.deadlineAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return "VALID";
}

export type FeedbackTokenState =
  | "VALID"
  | "NOT_FOUND"
  | "ALREADY_SENT"
  | "EXPIRED"
  /** O chamado não está mais fechado por este ciclo (foi reaberto). */
  | "UNAVAILABLE";

export function feedbackTokenState(
  cycle: {
    closedAt: Date | null;
    feedbackAt: Date | null;
    feedbackTokenIssuedAt: Date | null;
  },
  ticket: { status: TicketStatus; closedAt: Date | null },
  now: Date,
): FeedbackTokenState {
  if (cycle.feedbackAt) return "ALREADY_SENT";
  if (
    !cycle.closedAt ||
    ticket.status !== "CLOSED" ||
    ticket.closedAt?.getTime() !== cycle.closedAt.getTime()
  ) {
    return "UNAVAILABLE";
  }
  const issuedAt = cycle.feedbackTokenIssuedAt ?? cycle.closedAt;
  if (now.getTime() - issuedAt.getTime() > FEEDBACK_TOKEN_TTL_MS) {
    return "EXPIRED";
  }
  return "VALID";
}
