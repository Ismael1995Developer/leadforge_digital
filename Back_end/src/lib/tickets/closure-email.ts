/**
 * CODE_RENDERER dos e-mails do encerramento (2D):
 *
 * - `ticket.closure_confirmation_requested` — parecer + botões, ao solicitante;
 * - `ticket.completed` — aviso de encerramento com o motivo REAL + avaliação;
 * - `ticket.contested` — aviso interno à equipe.
 *
 * Todo texto vindo de pessoa (parecer, motivo, justificativa, assunto) passa
 * por `escapeHtml`. Links de ação chegam com `ACTION_TOKEN_PLACEHOLDER` no
 * lugar do token: a troca acontece no envio (ver `delivery-queue.ts`).
 */

import type { TicketClosureReason } from "@prisma/client";
import {
  emailButton,
  emailInfoRow,
  emailShell,
} from "@backend/lib/email/layout/shell";
import { escapeHtml } from "@backend/lib/shared/html";
import type { ClosureReportItem } from "./closure";

const esc = escapeHtml;

function escMultiline(s: string): string {
  return esc(s).replace(/\r\n|\r|\n/g, "<br/>");
}

const P = `margin:0 0 16px;font-size:14px;line-height:1.5;color:#333;`;

export function formatClosureDate(
  d: Date | string | null,
  timeZone = "America/Sao_Paulo",
): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("pt-BR", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
  });
}

function reportsBlock(reports: ClosureReportItem[], timeZone?: string): string {
  return reports
    .map((item) => {
      const rows = [
        emailInfoRow("Tarefa", esc(item.taskTitle)),
        emailInfoRow(
          "Concluída em",
          esc(formatClosureDate(item.completedAt, timeZone)),
        ),
      ].join("");
      return `
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:12px;">${rows}</table>
    <p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#555;">O que foi realizado</p>
    <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.55;color:#111;margin-bottom:20px;">${escMultiline(item.completionReport)}</div>`;
    })
    .join("");
}

function brandHeader(brandName: string): string {
  return `<p style="margin:8px 0 0;font-size:13px;opacity:.9;">${esc(brandName)}</p>`;
}

export function closureConfirmationSubject(protocol: string): string {
  return `Confirme a conclusão do chamado ${protocol}`;
}

export function closureReminderSubject(protocol: string): string {
  return `Lembrete: confirme a conclusão do chamado ${protocol}`;
}

export function renderClosureConfirmationEmail(input: {
  brandName: string;
  protocol: string;
  ticketSubject: string;
  requestSummary: string | null;
  reports: ClosureReportItem[];
  requestedAt: Date;
  /** Prazo esperado (a entrega real só pode estendê-lo). */
  deadlineAt: Date | null;
  confirmUrl: string;
  contestUrl: string;
  timeZone?: string;
  /** Padrão REQUEST. REMINDER = lembrete antes do encerramento automático. */
  kind?: "REQUEST" | "REMINDER";
  /** Padrão true (comportamento anterior). Desligado, não promete encerramento. */
  autoCloseEnabled?: boolean;
}): { subject: string; html: string } {
  const reminder = input.kind === "REMINDER";
  const autoClose = input.autoCloseEnabled !== false;
  const header = [
    emailInfoRow("Chamado", esc(input.protocol)),
    emailInfoRow("Título", esc(input.ticketSubject || "—")),
    ...(input.requestSummary
      ? [emailInfoRow("Solicitação", esc(input.requestSummary))]
      : []),
    emailInfoRow(
      "Concluído em",
      esc(formatClosureDate(input.requestedAt, input.timeZone)),
    ),
    ...(autoClose
      ? [
          emailInfoRow(
            "Responder até",
            input.deadlineAt
              ? esc(formatClosureDate(input.deadlineAt, input.timeZone))
              : "2 dias úteis a partir do recebimento",
          ),
        ]
      : []),
  ].join("");

  const inner = `
    <p style="${P}">
      ${
        reminder
          ? `Este é um lembrete: a conclusão do chamado <strong>${esc(input.protocol)}</strong> ainda aguarda a sua confirmação.`
          : `A equipe concluiu a execução do chamado <strong>${esc(input.protocol)}</strong>.`
      }
      Confira abaixo o que foi realizado e nos diga se está tudo certo.
    </p>
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:20px;">${header}</table>
    ${reportsBlock(input.reports, input.timeZone)}
    ${emailButton(input.confirmUrl, "Confirmar conclusão")}
    <p style="margin:0 0 8px;text-align:center;font-size:14px;">
      <a href="${input.contestUrl}" style="color:#b45309;font-weight:bold;">Solicitar correção</a>
    </p>
    <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#666;">
      O chamado continua aberto até a sua resposta.${
        autoClose
          ? " Se não houver manifestação no prazo, ele será encerrado automaticamente."
          : ""
      } O link é pessoal e vale
      para uma única resposta.
    </p>`;

  return {
    subject: reminder
      ? closureReminderSubject(input.protocol)
      : closureConfirmationSubject(input.protocol),
    html: emailShell(
      brandHeader(input.brandName),
      "Confirme a conclusão do atendimento",
      inner,
      "Este é um e-mail automático. Não encaminhe: o link permite responder em seu nome.",
    ),
  };
}

/** Frase exigida para o encerramento por prazo — nunca "aceitou". */
export const AUTO_CLOSE_SENTENCE =
  "Como não recebemos manifestação dentro do prazo, o chamado foi encerrado automaticamente.";

export function closureCompletedSubject(protocol: string): string {
  return `Chamado ${protocol} encerrado`;
}

export function renderClosureCompletedEmail(input: {
  brandName: string;
  protocol: string;
  ticketSubject: string;
  reason: TicketClosureReason;
  justification: string | null;
  closedAt: Date;
  /** Base do link de avaliação, sem a nota (`…?t=TOKEN`). */
  feedbackUrl: string;
  timeZone?: string;
}): { subject: string; html: string } {
  const lead =
    input.reason === "REQUESTER_ACCEPTED"
      ? `Obrigado por confirmar. O chamado <strong>${esc(input.protocol)}</strong> foi encerrado.`
      : input.reason === "NO_REQUESTER_RESPONSE"
        ? esc(AUTO_CLOSE_SENTENCE)
        : `O chamado <strong>${esc(input.protocol)}</strong> foi encerrado pela nossa equipe.`;

  const rows = [
    emailInfoRow("Chamado", esc(input.protocol)),
    emailInfoRow("Título", esc(input.ticketSubject || "—")),
    emailInfoRow(
      "Encerrado em",
      esc(formatClosureDate(input.closedAt, input.timeZone)),
    ),
    ...(input.reason === "MANAGER_DECISION" && input.justification
      ? [emailInfoRow("Justificativa", escMultiline(input.justification))]
      : []),
  ].join("");

  const stars = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<a href="${input.feedbackUrl}&amp;nota=${n}" style="display:inline-block;margin:0 4px;padding:10px 14px;border:1px solid #e5e7eb;border-radius:8px;color:#111;text-decoration:none;font-weight:bold;">${n}</a>`,
    )
    .join("");

  const inner = `
    <p style="${P}">${lead}</p>
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:20px;">${rows}</table>
    <p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#333;text-align:center;">Como foi o atendimento? (1 = ruim, 5 = ótimo)</p>
    <div style="text-align:center;margin:0 0 16px;">${stars}</div>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#666;">
      A avaliação é opcional e não reabre o chamado. Se algo ainda não estiver
      certo, responda este e-mail ou abra um novo chamado.
    </p>`;

  return {
    subject: closureCompletedSubject(input.protocol),
    html: emailShell(
      brandHeader(input.brandName),
      "Chamado encerrado",
      inner,
      "Este é um e-mail automático. O link de avaliação é pessoal e vale uma vez.",
    ),
  };
}

export function renderClosureContestedInternalEmail(input: {
  brandName: string;
  protocol: string;
  ticketSubject: string;
  cycle: number;
  reason: string;
  reopenSlaDueAt: Date | null;
  panelUrl: string;
  timeZone?: string;
}): { subject: string; html: string } {
  const rows = [
    emailInfoRow("Chamado", esc(input.protocol)),
    emailInfoRow("Título", esc(input.ticketSubject || "—")),
    emailInfoRow("Ciclo", String(input.cycle)),
    emailInfoRow("Prioridade", "Urgente"),
    emailInfoRow(
      "SLA da reabertura",
      input.reopenSlaDueAt
        ? esc(formatClosureDate(input.reopenSlaDueAt, input.timeZone))
        : "Calendário indisponível — prazo não calculado",
    ),
  ].join("");

  const inner = `
    <p style="${P}">
      O solicitante pediu correção no chamado <strong>${esc(input.protocol)}</strong>.
      O mesmo chamado foi reaberto com prioridade urgente.
    </p>
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:20px;">${rows}</table>
    <p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#555;">Motivo informado</p>
    <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.55;color:#111;margin-bottom:20px;">${escMultiline(input.reason)}</div>
    ${emailButton(input.panelUrl, "Abrir o chamado")}
    <p style="margin:0;font-size:12px;line-height:1.5;color:#666;">
      A classificação financeira não mudou: se for correção em garantia ou
      escopo novo, decida na triagem do chamado.
    </p>`;

  return {
    subject: `Contestação recebida — chamado ${input.protocol}`,
    html: emailShell(
      brandHeader(input.brandName),
      "Contestação recebida",
      inner,
    ),
  };
}
