/**
 * CODE_RENDERER — `ticket.execution_completed`.
 * Parecer(es) das Tasks vinculadas, enviado ao fechar o chamado.
 */

import { emailInfoRow, emailShell } from "@/lib/email/layout/shell";

export interface TicketExecutionReportItem {
  taskTitle: string;
  completionReport: string;
  assigneeName: string | null;
  completedAtLabel: string;
}

export interface TicketExecutionCompletedEmailInput {
  brandName: string;
  protocol: string;
  ticketSubject: string;
  /** Um ou mais pareceres (todas as Tasks DONE com texto). */
  reports: TicketExecutionReportItem[];
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Escapa e preserva quebras de linha como &lt;br/&gt;. */
function escMultiline(s: string): string {
  return esc(s).replace(/\r\n|\r|\n/g, "<br/>");
}

export function ticketExecutionCompletedSubject(
  input: Pick<TicketExecutionCompletedEmailInput, "protocol">,
): string {
  return `Chamado ${input.protocol} resolvido — parecer da execução`;
}

function renderReportBlock(item: TicketExecutionReportItem): string {
  const rows = [
    emailInfoRow("Tarefa", esc(item.taskTitle)),
    ...(item.assigneeName
      ? [emailInfoRow("Responsável", esc(item.assigneeName))]
      : []),
    emailInfoRow("Concluída em", esc(item.completedAtLabel)),
  ].join("");

  return `
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:12px;">
      ${rows}
    </table>
    <p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#555;">Parecer da execução</p>
    <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.55;color:#111;margin-bottom:20px;">
      ${escMultiline(item.completionReport)}
    </div>`;
}

export function renderTicketExecutionCompletedEmail(
  input: TicketExecutionCompletedEmailInput,
): { subject: string; html: string } {
  const subject = ticketExecutionCompletedSubject(input);
  const headerRows = [
    emailInfoRow("Chamado", esc(input.protocol)),
    emailInfoRow("Assunto", esc(input.ticketSubject || "—")),
  ].join("");

  const reportsHtml =
    input.reports.length > 0
      ? input.reports.map(renderReportBlock).join("")
      : `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#333;">O chamado foi encerrado.</p>`;

  const inner = `
    <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#333;">
      O chamado <strong>${esc(input.protocol)}</strong> foi
      <strong>resolvido</strong>. Segue o parecer do que foi realizado.
    </p>
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:20px;">
      ${headerRows}
    </table>
    ${reportsHtml}`;

  return {
    subject,
    html: emailShell(
      `<p style="margin:8px 0 0;font-size:13px;opacity:.9;">${esc(input.brandName)}</p>`,
      "Chamado resolvido",
      inner,
      "Este é um e-mail automático sobre o encerramento do chamado. Em caso de dúvida, responda esta mensagem.",
    ),
  };
}
