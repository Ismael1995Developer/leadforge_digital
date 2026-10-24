/**
 * O e-mail que o solicitante recebe quando o aprovador responde, e o que o
 * secundário recebe quando o pedido é encaminhado a ele.
 *
 * Dois riscos que um typecheck não pega:
 *
 * 1. O MOTIVO é texto livre digitado por outra pessoa e vai parar em HTML.
 *    Sem escape, um "<script>" no motivo vira tag na caixa de entrada de
 *    quem abriu o chamado.
 * 2. Prometer o que ninguém registrou. Nenhum e-mail daqui diz quando o
 *    atendimento começa nem em que posição da fila está o chamado.
 */

import { describe, expect, it } from "vitest";
import type { Ticket } from "@prisma/client";
import {
  decisionSubject,
  escalationSubject,
  renderDecisionEmail,
  renderTriageEmail,
} from "./email";
import { getTicketForm } from "./form-config";

const cfg = getTicketForm("myfamily")!;

function ticketFake(over: Partial<Ticket> = {}): Ticket {
  return {
    code: "MF-0042",
    protocol: "OS-2026-000042",
    requesterName: "Joana",
    requesterEmail: "joana@cliente.test",
    requesterPhone: null,
    type: "SUPORTE",
    category: "SISTEMA",
    priority: "MEDIUM",
    description: "O relatório não abre.",
    technicalAnalysis: "Reconstruir o índice.",
    desiredDate: null,
    address: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    cep: null,
    complexity: "MEDIUM",
    estimatedMinutes: 180,
    hourlyRateCentsSnapshot: 12000,
    estimatedAmountCents: 36000,
    exposureAtTriageCents: 500000,
    exposureLimitCentsSnapshot: 200000,
    billable: true,
    ...over,
  } as unknown as Ticket;
}

describe("renderDecisionEmail", () => {
  it("aprovado: diz que está liberado, sem prometer data", () => {
    const html = renderDecisionEmail(ticketFake(), cfg, {
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });
    expect(html).toContain("aprovada");
    expect(html).toContain("OS-2026-000042");
    expect(html).not.toMatch(/Motivo informado/);
    expect(html).not.toMatch(/posi[çc][ãa]o na fila/i);
    expect(html).not.toMatch(/previs[ãa]o de atendimento/i);
  });

  it("recusado: mostra o motivo e diz que não será iniciado", () => {
    const html = renderDecisionEmail(ticketFake(), cfg, {
      decision: "REJECTED",
      reason: "Valor acima do orçamento deste mês.",
      deferredUntil: null,
    });
    expect(html).toContain("recusada");
    expect(html).toContain("não será iniciado");
    expect(html).toContain("Valor acima do orçamento deste mês.");
  });

  it("adiado: mostra a data em pt-BR e o motivo", () => {
    // 03:00 UTC = 00:00 em São Paulo — o dia 1º, não o 30 de novembro.
    const html = renderDecisionEmail(ticketFake(), cfg, {
      decision: "DEFERRED",
      reason: "Retomar no próximo trimestre.",
      deferredUntil: new Date("2026-12-01T03:00:00.000Z"),
    });
    expect(html).toContain("adiado até 01/12/2026");
    expect(html).toContain("Retomar no próximo trimestre.");
  });

  it("o motivo NUNCA vira HTML", () => {
    const html = renderDecisionEmail(ticketFake(), cfg, {
      decision: "REJECTED",
      reason: '<script>alert(1)</script> <img src=x onerror="roubar()">',
      deferredUntil: null,
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
  });

  it("o assunto identifica o chamado sem vazar motivo nem valor", () => {
    const assunto = decisionSubject(ticketFake(), cfg);
    expect(assunto).toContain("MF-0042");
    expect(assunto).not.toMatch(/R\$/);
  });
});

describe("pedido encaminhado ao segundo aprovador", () => {
  const url = "https://exemplo.test/chamados/aprovacao?t=abc";

  it("explica por que chegou até quem lê", () => {
    const html = renderTriageEmail(ticketFake(), cfg, {
      approvalUrl: url,
      escalated: true,
    });
    expect(html).toMatch(/encaminhado a você/i);
    expect(html).toMatch(/n[ãa]o respondeu/i);
  });

  it("não cumprimenta como se fosse o solicitante", () => {
    // Quem lê é o SECUNDÁRIO. "Olá Joana" mandaria o pedido para a pessoa
    // errada acreditando que o chamado é dela.
    const html = renderTriageEmail(ticketFake(), cfg, {
      approvalUrl: url,
      escalated: true,
    });
    expect(html).not.toContain("Olá <strong>Joana</strong>");
    // Mas o solicitante continua identificado no corpo.
    expect(html).toContain("Solicitante: <strong>Joana</strong>");
  });

  it("traz os três botões de decisão e o mesmo conteúdo a decidir", () => {
    const html = renderTriageEmail(ticketFake(), cfg, {
      approvalUrl: url,
      escalated: true,
    });
    expect(html).toContain("Aprovar execução");
    expect(html).toContain("Rejeitar");
    expect(html).toContain("&decisao=adiar");
    expect(html).toContain("Valor estimado");
  });

  it("sem o encaminhamento, o e-mail original não muda", () => {
    const html = renderTriageEmail(ticketFake(), cfg, { approvalUrl: url });
    expect(html).toContain("Olá <strong>Joana</strong>");
    expect(html).not.toMatch(/encaminhado a você/i);
  });

  it("o assunto marca que é um encaminhamento", () => {
    expect(escalationSubject(ticketFake(), cfg)).toMatch(/encaminhado/i);
  });
});

describe("cópia informativa ao solicitante (pedido foi a outra pessoa)", () => {
  it("diz que aguarda autorização e que a execução está parada", () => {
    const html = renderTriageEmail(ticketFake(), cfg, {
      pendingElsewhere: true,
    });
    expect(html).toMatch(/aguardando autoriza/i);
    expect(html).toMatch(/execu[çc][ãa]o fica parada/i);
    expect(html).toContain("OS-2026-000042");
  });

  it("não tem botões, link nem tabela de exposição — não é ele quem decide", () => {
    const html = renderTriageEmail(ticketFake(), cfg, {
      pendingElsewhere: true,
    });
    expect(html).not.toContain("Aprovar execução");
    expect(html).not.toContain("aprovacao?t=");
    expect(html).not.toContain("Por que pedimos sua aprovação");
  });

  it("nunca anuncia liberação", () => {
    const html = renderTriageEmail(ticketFake(), cfg, {
      pendingElsewhere: true,
    });
    expect(html).not.toMatch(/liberado para execu/i);
    expect(html).not.toContain("Analisado e liberado");
  });
});
