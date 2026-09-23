/**
 * Templates dos avisos de fila e SLA ao solicitante — 2C, etapa 7
 * (`docs/tickets-2c-fila-sla.md`, seção 3.7, D14).
 *
 * Dois riscos que um typecheck não pega, mesmo padrão de
 * `email.decision.test.ts`:
 *
 * 1. `Ticket.subject` é texto livre digitado por quem abriu o chamado —
 *    sem escape, um `<script>` no assunto vira tag na caixa de entrada.
 * 2. Prometer o que não foi congelado: o e-mail de entrada na fila é
 *    SIMULAÇÃO (seção 3.3), nunca sem o aviso de que pode mudar; o e-mail
 *    de troca de classe é o PRAZO congelado (seção 3.4) — nunca inventa
 *    data quando `slaStartDueAt` é nulo.
 */

import { describe, expect, it } from "vitest";
import type { Ticket } from "@prisma/client";
import {
  executionStartedSubject,
  priorityChangedSubject,
  queueEnteredSubject,
  renderExecutionStartedEmail,
  renderPriorityChangedEmail,
  renderQueueEnteredEmail,
} from "./email";
import { getTicketForm } from "./form-config";

const cfg = getTicketForm("myfamily")!;

function ticketFake(over: Partial<Ticket> = {}): Ticket {
  return {
    code: "MF-0099",
    protocol: "OS-2026-000099",
    requesterName: "Joana",
    requesterEmail: "joana@cliente.test",
    requesterPhone: null,
    type: "suporte",
    category: null,
    subject: null,
    description: null,
    technicalAnalysis: null,
    desiredDate: null,
    address: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    cep: null,
    priority: "MEDIUM",
    estimatedMinutes: 180,
    hourlyRateCentsSnapshot: 12000,
    estimatedAmountCents: 36000,
    exposureAtTriageCents: 500000,
    exposureLimitCentsSnapshot: 200000,
    billable: true,
    internalNotes: "Nota interna sensível — nunca sai daqui.",
    ...over,
  } as unknown as Ticket;
}

describe("renderQueueEnteredEmail", () => {
  const previsao = new Date("2026-09-25T15:00:00-03:00");

  it("mostra posição e previsão (só a data, sem hora — seção 3.3)", () => {
    const html = renderQueueEnteredEmail(ticketFake(), cfg, {
      position: 3,
      predictedStartAt: previsao,
    });
    expect(html).toContain("3º");
    expect(html).toContain("25/09/2026");
    expect(html).not.toMatch(/\d{2}:\d{2}/); // nenhuma HORA na página
  });

  it("sempre traz o aviso de que a previsão pode mudar", () => {
    const html = renderQueueEnteredEmail(ticketFake(), cfg, {
      position: 1,
      predictedStartAt: previsao,
    });
    expect(html).toContain("pode mudar");
    expect(html).toContain("Não é um prazo garantido");
  });

  it("escapa o assunto (texto livre do solicitante)", () => {
    const html = renderQueueEnteredEmail(
      ticketFake({ subject: '<script>alert("xss")</script>' }),
      cfg,
      { position: 1, predictedStartAt: previsao },
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("sem assunto, não mostra a linha 'Assunto'", () => {
    const html = renderQueueEnteredEmail(ticketFake({ subject: null }), cfg, {
      position: 1,
      predictedStartAt: previsao,
    });
    expect(html).not.toContain("Assunto:");
  });

  it("nunca traz valor, nota interna nem token", () => {
    const html = renderQueueEnteredEmail(
      ticketFake({
        internalNotes: "SEGREDO-INTERNO-8271",
        estimatedAmountCents: 999999,
      }),
      cfg,
      { position: 1, predictedStartAt: previsao },
    );
    expect(html).not.toContain("SEGREDO-INTERNO-8271");
    expect(html).not.toContain("999999");
    expect(html).not.toMatch(/R\$/); // nenhum valor monetário
    expect(html).not.toMatch(/[a-f0-9]{32,}/); // nada que pareça um token
  });

  it("escapa o nome do solicitante", () => {
    const html = renderQueueEnteredEmail(
      ticketFake({ requesterName: '<b>Nome"Malicioso</b>' }),
      cfg,
      { position: 2, predictedStartAt: previsao },
    );
    expect(html).not.toContain('<b>Nome"Malicioso</b>');
  });
});

describe("queueEnteredSubject", () => {
  it("inclui o código do chamado", () => {
    expect(queueEnteredSubject(ticketFake(), cfg)).toContain("MF-0099");
  });
});

describe("renderPriorityChangedEmail", () => {
  it("mostra a classe nova e o prazo, quando existe", () => {
    const prazo = new Date("2026-09-24T10:00:00-03:00");
    const html = renderPriorityChangedEmail(ticketFake(), cfg, {
      slaClass: "URGENT",
      slaStartDueAt: prazo,
    });
    expect(html).toContain("urgente");
    expect(html).toContain("24/09/2026");
  });

  it("calendário indisponível: NUNCA inventa data — mostra 'em processamento'", () => {
    const html = renderPriorityChangedEmail(ticketFake(), cfg, {
      slaClass: "URGENT",
      slaStartDueAt: null,
    });
    expect(html).toContain("em processamento");
    expect(html).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it("nunca leva o motivo da reclassificação (é interno, não vai ao cliente)", () => {
    const html = renderPriorityChangedEmail(ticketFake(), cfg, {
      slaClass: "STANDARD",
      slaStartDueAt: new Date("2026-09-24T10:00:00-03:00"),
    });
    expect(html).not.toContain("Motivo");
  });
});

describe("priorityChangedSubject", () => {
  it("inclui o código do chamado", () => {
    expect(priorityChangedSubject(ticketFake(), cfg)).toContain("MF-0099");
  });
});

describe("renderExecutionStartedEmail", () => {
  it("confirma o início do atendimento", () => {
    const html = renderExecutionStartedEmail(ticketFake(), cfg);
    expect(html).toContain("atendimento");
    expect(html).toContain("começou");
  });

  it("escapa o assunto (texto livre do solicitante)", () => {
    const html = renderExecutionStartedEmail(
      ticketFake({ subject: '<script>alert("xss")</script>' }),
      cfg,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("nunca traz posição, previsão, valor, nota interna nem token", () => {
    const html = renderExecutionStartedEmail(
      ticketFake({
        internalNotes: "SEGREDO-INTERNO-8271",
        estimatedAmountCents: 999999,
      }),
      cfg,
    );
    expect(html).not.toContain("SEGREDO-INTERNO-8271");
    expect(html).not.toContain("999999");
    expect(html).not.toMatch(/R\$/);
    expect(html).not.toMatch(/[a-f0-9]{32,}/);
    expect(html).not.toMatch(/posição/i);
  });

  it("escapa o nome do solicitante", () => {
    const html = renderExecutionStartedEmail(
      ticketFake({ requesterName: '<b>Nome"Malicioso</b>' }),
      cfg,
    );
    expect(html).not.toContain('<b>Nome"Malicioso</b>');
  });
});

describe("executionStartedSubject", () => {
  it("inclui o código do chamado", () => {
    expect(executionStartedSubject(ticketFake(), cfg)).toContain("MF-0099");
  });
});
