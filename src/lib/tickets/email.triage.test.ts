/**
 * O e-mail de triagem — o único que o solicitante recebe.
 *
 * Dois riscos moram aqui, e nenhum dos dois aparece num typecheck:
 *
 * 1. **Anunciar liberação que não existe.** Num espaço com aprovação externa
 *    DESATIVADA, um chamado acima do limite de exposição continua parado
 *    esperando autorização financeira. Dizer "liberado" nesse caso faria a
 *    pessoa contar com um atendimento que ninguém autorizou.
 * 2. **Inventar promessa.** Nesta etapa o sistema não decide posição na fila
 *    nem data de atendimento. Escrever qualquer uma das duas seria compromisso
 *    que não existe em lugar nenhum do banco.
 */

import { describe, expect, it } from "vitest";
import type { Ticket } from "@prisma/client";
import { renderTriageEmail, triageSubject } from "./email";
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
    technicalAnalysis: "Índice corrompido; reconstruir.",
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

describe("renderTriageEmail — o que a mensagem afirma", () => {
  it("sem aprovação pendente: diz que está liberado", () => {
    const html = renderTriageEmail(ticketFake(), cfg, { approvalUrl: null });
    expect(html).toContain("liberado para execução");
    expect(html).toContain("Analisado e liberado para execução");
    expect(html).not.toContain("Aprovar execução");
  });

  it("com autorização pendente NUNCA anuncia liberação", () => {
    // O caso do espaço com aprovação DESATIVADA e chamado acima do limite: a
    // configuração dispensou a aprovação operacional, mas o dinheiro ainda
    // trava. Se este teste quebrar, o e-mail passou a prometer execução que
    // não foi autorizada.
    const html = renderTriageEmail(ticketFake(), cfg, {
      approvalUrl: "https://exemplo.test/chamados/aprovacao?t=abc",
    });
    expect(html).toContain("aguardando sua autorização");
    expect(html).toContain("a execução fica parada");
    expect(html).not.toContain("liberado para execução");
    expect(html).not.toContain("Não é preciso responder");
  });

  it("não inventa posição na fila nem data de atendimento", () => {
    for (const url of [null, "https://exemplo.test/a?t=x"]) {
      const html = renderTriageEmail(ticketFake(), cfg, { approvalUrl: url });
      expect(html).not.toMatch(/posi[çc][ãa]o na fila/i);
      expect(html).not.toMatch(/\b\d+[ºo]\s+da fila\b/i);
      expect(html).not.toMatch(/previs[ãa]o de atendimento/i);
      expect(html).not.toMatch(/ser[áa] atendido em/i);
      expect(html).not.toMatch(/data de atendimento/i);
    }
  });

  it("carrega nome, OS, complexidade e tempo estimado", () => {
    const html = renderTriageEmail(ticketFake(), cfg, { approvalUrl: null });
    expect(html).toContain("Joana");
    expect(html).toContain("OS-2026-000042");
    expect(html).toContain("Complexidade");
    expect(html).toContain("Tempo estimado");
    expect(html).toContain("3h");
  });

  it("chamado sem OS ainda gravada cai no código, nunca em vazio", () => {
    // Chamado antigo, de antes do protocolo existir. O e-mail precisa
    // identificar o chamado de algum jeito — string vazia deixaria a pessoa
    // sem como nos procurar.
    const html = renderTriageEmail(ticketFake({ protocol: null }), cfg, {});
    expect(html).toContain("MF-0042");
  });

  it("valor só aparece quando há cobrança", () => {
    const comCobranca = renderTriageEmail(ticketFake(), cfg, {});
    expect(comCobranca).toContain("Valor estimado");

    const semCobranca = renderTriageEmail(
      ticketFake({ billable: false, estimatedAmountCents: null }),
      cfg,
      {},
    );
    expect(semCobranca).not.toContain("Valor estimado");
    expect(semCobranca).toContain("não gera cobrança");
    // Mas o tempo estimado continua: é informação útil mesmo de graça.
    expect(semCobranca).toContain("Tempo estimado");
  });

  it("o assunto identifica o chamado sem vazar valor", () => {
    const assunto = triageSubject(ticketFake(), cfg);
    expect(assunto).toContain("MF-0042");
    expect(assunto).not.toMatch(/R\$/);
  });
});
