/**
 * Preview seguro de `ticket.execution_completed` — fixture fictícia, sem SMTP.
 */

import { renderTicketExecutionCompletedEmail } from "./execution-completed-email";

export function buildTicketExecutionCompletedPreview(brandName?: string) {
  return renderTicketExecutionCompletedEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    protocol: "OS-1234",
    ticketSubject: "Chamado de demonstração",
    reports: [
      {
        taskTitle: "Ajuste de integração",
        completionReport:
          "Foi corrigida a validação do cadastro e realizado teste de funcionamento.",
        assigneeName: "Técnico Exemplo",
        completedAtLabel: "25/09/2026, 10:00",
      },
    ],
  });
}
