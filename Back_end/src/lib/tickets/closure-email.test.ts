/**
 * E-mails do encerramento (2D): texto exigido, escape de todo conteúdo vindo
 * de pessoa e links de ação só com o placeholder (o token real entra no envio).
 */

import { describe, expect, it } from "vitest";
import { ACTION_TOKEN_PLACEHOLDER } from "@backend/lib/email/delivery-queue";
import {
  AUTO_CLOSE_SENTENCE,
  renderClosureCompletedEmail,
  renderClosureConfirmationEmail,
  renderClosureContestedInternalEmail,
} from "./closure-email";

const XSS = `<img src=x onerror=alert(1)>`;
const LINK = `https://app.test/chamados/encerramento?t=${ACTION_TOKEN_PLACEHOLDER}`;

function confirmation() {
  return renderClosureConfirmationEmail({
    brandName: "MyFamily",
    protocol: "OS-2026-000123",
    ticketSubject: `Assunto ${XSS}`,
    requestSummary: `Pedido ${XSS}`,
    reports: [
      {
        taskId: "t1",
        taskTitle: `Tarefa ${XSS}`,
        completionReport: `Linha 1\n${XSS}`,
        assigneeName: `Ana ${XSS}`,
        completedAt: "2026-10-08T13:00:00.000Z",
      },
    ],
    requestedAt: new Date("2026-10-08T13:00:00.000Z"),
    deadlineAt: new Date("2026-10-13T13:00:00.000Z"),
    confirmUrl: `${LINK}&acao=confirmar`,
    contestUrl: `${LINK}&acao=corrigir`,
  });
}

describe("pedido de confirmação da conclusão", () => {
  it("assunto exigido e os dois botões", () => {
    const { subject, html } = confirmation();
    expect(subject).toBe("Confirme a conclusão do chamado OS-2026-000123");
    expect(html).toContain("Confirmar conclusão");
    expect(html).toContain("Solicitar correção");
    expect(html).toContain("acao=confirmar");
    expect(html).toContain("acao=corrigir");
  });

  it("nunca diz que o chamado já está encerrado", () => {
    const { html } = confirmation();
    expect(html).not.toMatch(/foi encerrado|está encerrado|já encerrado/i);
    expect(html).toContain("continua aberto até a sua resposta");
  });

  it("parecer, prazo e dados vindos de pessoa são escapados", () => {
    const { html } = confirmation();
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("Linha 1<br/>");
    expect(html).toContain("13/10/2026");
  });

  it("o link sai com placeholder — nenhum token real no HTML renderizado", () => {
    const { html } = confirmation();
    expect(html).toContain(ACTION_TOKEN_PLACEHOLDER);
  });
});

describe("aviso de encerramento + avaliação", () => {
  const base = {
    brandName: "MyFamily",
    protocol: "OS-2026-000123",
    ticketSubject: "Assunto",
    closedAt: new Date("2026-10-13T13:00:00.000Z"),
    feedbackUrl: `https://app.test/chamados/avaliacao?t=${ACTION_TOKEN_PLACEHOLDER}`,
    justification: null,
  };

  it("prazo vencido usa a frase exigida e nunca fala em aceite", () => {
    const { html } = renderClosureCompletedEmail({
      ...base,
      reason: "NO_REQUESTER_RESPONSE",
    });
    expect(html).toContain(AUTO_CLOSE_SENTENCE);
    expect(html).not.toMatch(/obrigado por confirmar|confirmou/i);
  });

  it("aceite agradece a confirmação", () => {
    const { subject, html } = renderClosureCompletedEmail({
      ...base,
      reason: "REQUESTER_ACCEPTED",
    });
    expect(subject).toBe("Chamado OS-2026-000123 encerrado");
    expect(html).toContain("Obrigado por confirmar");
    expect(html).not.toContain(AUTO_CLOSE_SENTENCE);
  });

  it("decisão do gestor mostra a justificativa escapada", () => {
    const { html } = renderClosureCompletedEmail({
      ...base,
      reason: "MANAGER_DECISION",
      justification: `Resolvido por telefone ${XSS}`,
    });
    expect(html).toContain("Justificativa");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("cinco links de nota, todos com placeholder", () => {
    const { html } = renderClosureCompletedEmail({
      ...base,
      reason: "REQUESTER_ACCEPTED",
    });
    for (let n = 1; n <= 5; n++) expect(html).toContain(`&amp;nota=${n}`);
    expect(html).toContain("não reabre o chamado");
  });
});

describe("aviso interno de contestação", () => {
  it("motivo escapado, SLA da reabertura e sem token", () => {
    const { subject, html } = renderClosureContestedInternalEmail({
      brandName: "MyFamily",
      protocol: "OS-2026-000123",
      ticketSubject: "Assunto",
      cycle: 2,
      reason: `Não funcionou\n${XSS}`,
      reopenSlaDueAt: new Date("2026-10-14T13:00:00.000Z"),
      panelUrl: "https://app.test/dashboard/tickets?ticket=abc",
    });
    expect(subject).toContain("Contestação recebida");
    expect(html).not.toContain("<img");
    expect(html).toContain("Não funcionou<br/>");
    expect(html).toContain("14/10/2026");
    expect(html).not.toContain(ACTION_TOKEN_PLACEHOLDER);
    expect(html).toContain("classificação financeira não mudou");
  });
});

describe("confidencialidade da execução", () => {
  it("o e-mail ao solicitante nunca traz o responsável pela tarefa", () => {
    const { html } = confirmation();
    expect(html).not.toContain("Responsável");
    expect(html).not.toContain("Ana ");
  });
});
