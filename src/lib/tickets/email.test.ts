/**
 * Escape de HTML nos e-mails de chamado.
 *
 * Tudo que entra aqui veio de um formulário PÚBLICO, sem login: nome, assunto
 * e descrição são texto de estranho. O e-mail da equipe é aberto por quem
 * triage, num cliente que renderiza HTML — então um `<script>`/`<img onerror>`
 * que passasse inteiro seria injeção na caixa de quem atende, não só um
 * detalhe estético.
 *
 * Os testes afirmam as duas metades: a tag bruta NUNCA aparece, e o texto
 * continua legível (escapado, não removido — apagar o conteúdo esconderia do
 * atendente o que a pessoa realmente escreveu).
 */

import { describe, expect, it } from "vitest";
import type { Ticket } from "@prisma/client";
import {
  renderRequesterEmail,
  renderTeamEmail,
  renderTriageEmail,
} from "./email";
import { getTicketForm } from "./form-config";

const cfg = getTicketForm("myfamily")!;

const XSS = "<script>alert(1)</script>";

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "tkt-1",
    tenantId: "leadforge",
    space: "myfamily",
    number: 1,
    code: "MF-0001",
    type: "suporte",
    category: "computador",
    subject: "Assunto normal",
    description: "Descrição normal",
    requesterName: "Fulano de Tal",
    requesterEmail: "fulano@exemplo.com",
    requesterPhone: null,
    priority: "MEDIUM",
    priorityRequested: "MEDIUM",
    desiredDate: null,
    cep: null,
    address: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    consent: true,
    consentAt: new Date("2026-09-14T12:00:00.000Z"),
    status: "OPEN",
    internalNotes: null,
    source: "public",
    taskId: null,
    createdById: null,
    deletedAt: null,
    createdAt: new Date("2026-09-14T12:00:00.000Z"),
    updatedAt: new Date("2026-09-14T12:00:00.000Z"),
    ...overrides,
  } as Ticket;
}

const ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;";

describe("e-mails de chamado — payload malicioso nunca vira HTML", () => {
  // `renderedIn` diz onde o campo aparece: o e-mail do solicitante não
  // imprime o assunto (só código, dados e descrição), então exigir o texto
  // escapado lá seria testar algo que não existe.
  it.each([
    ["descrição", { description: XSS }, "ambos"],
    ["nome do solicitante", { requesterName: XSS }, "ambos"],
    ["endereço", { address: XSS }, "ambos"],
    ["assunto", { subject: XSS }, "equipe"],
  ] as const)(
    "%s com <script> nunca sai como tag — e o texto continua legível",
    (_campo, overrides, renderedIn) => {
      const t = ticket(overrides);
      const requester = renderRequesterEmail(t, cfg);
      const team = renderTeamEmail(t, cfg, "https://exemplo.test/x");

      // A metade inegociável vale para os DOIS, sempre.
      for (const html of [requester, team]) {
        expect(html).not.toContain("<script>");
        expect(html).not.toContain("</script>");
      }

      // Escapado, não apagado: quem triage precisa ver o que a pessoa escreveu.
      expect(team).toContain(ESCAPED);
      if (renderedIn === "ambos") expect(requester).toContain(ESCAPED);
    },
  );

  it("atributo de evento (img onerror) também não sobrevive — o '<' já quebra a tag", () => {
    const payload = '<img src=x onerror="alert(1)">';
    const html = renderTeamEmail(ticket({ description: payload }), cfg);

    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("aspas em atributo não escapam do contexto (nome vai pra alt/href em algumas variantes)", () => {
    const html = renderRequesterEmail(
      ticket({ requesterName: '" onmouseover="alert(1)' }),
      cfg,
    );
    expect(html).not.toContain('" onmouseover="alert(1)');
    expect(html).toContain("&quot; onmouseover=&quot;alert(1)");
  });

  it("e-mail de conteúdo legítimo continua saindo normal (o escape não estraga o caso comum)", () => {
    const html = renderRequesterEmail(ticket(), cfg);
    expect(html).toContain("MF-0001");
    expect(html).toContain("Fulano de Tal");
    expect(html).toContain("Descrição normal");
  });
});

describe("renderTriageEmail — o único e-mail ao solicitante", () => {
  const triado = (overrides: Partial<Ticket> = {}) =>
    ticket({
      billable: true,
      estimatedMinutes: 90,
      hourlyRateCentsSnapshot: 15000,
      estimatedAmountCents: 22500,
      technicalAnalysis: "Trocar o cabo e revisar o driver.",
      ...overrides,
    });

  it("mostra estimativa, valor/hora, valor estimado e o aviso das horas reais", () => {
    const html = renderTriageEmail(triado(), cfg);

    expect(html).toContain("1h30");
    // Só a parte numérica: o Intl pt-BR separa "R$" do valor com espaço não
    // separável (U+00A0), e asserção com espaço comum falharia por isso.
    expect(html).toContain("150,00"); // valor/hora
    expect(html).toContain("225,00"); // valor estimado
    expect(html).toContain("horas efetivamente executadas");
  });

  it("sem aprovação necessária, não há botão nenhum", () => {
    const html = renderTriageEmail(triado(), cfg);
    expect(html).not.toContain("Aprovar execução");
    // Insensível a maiúscula: o que importa é a mensagem dizer que não há
    // nada a responder, não a grafia exata da frase.
    expect(html).toMatch(/n[ãa]o é preciso responder/i);
    expect(html).toContain("liberado para execução");
  });

  it("com aprovação, os DOIS botões e a conta da exposição aparecem no MESMO e-mail", () => {
    const html = renderTriageEmail(
      triado({
        requiresClientApproval: true,
        exposureAtTriageCents: 180000,
        exposureLimitCentsSnapshot: 200000,
      }),
      cfg,
      { approvalUrl: "https://exemplo.test/chamados/aprovacao?t=abc" },
    );

    expect(html).toContain("Aprovar execução");
    expect(html).toContain("Rejeitar");
    expect(html).toContain("decisao=aprovar");
    expect(html).toContain("decisao=rejeitar");
    // A conta que justifica o pedido.
    expect(html).toContain("1.800,00"); // aberto hoje
    expect(html).toContain("2.000,00"); // limite
    expect(html).toContain("2.025,00"); // total previsto
  });

  it("chamado não faturável diz isso e não mostra valor", () => {
    const html = renderTriageEmail(
      ticket({ billable: false, technicalAnalysis: "Cortesia." }),
      cfg,
    );
    expect(html).toContain("não gera cobrança");
    expect(html).not.toContain("Valor/hora");
  });

  it.each([
    ["análise técnica", { technicalAnalysis: XSS }],
    ["descrição", { description: XSS }],
    ["nome", { requesterName: XSS }],
  ] as const)("%s com <script> é escapada", (_campo, overrides) => {
    const html = renderTriageEmail(triado(overrides), cfg);

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("</script>");
    expect(html).toContain(ESCAPED);
  });

  it("URL de aprovação maliciosa é escapada, nunca concatenada crua", () => {
    const html = renderTriageEmail(
      triado({ requiresClientApproval: true }),
      cfg,
      {
        approvalUrl: '"><script>alert(1)</script>',
      },
    );
    expect(html).not.toContain("<script>");
  });
});

describe("renderTeamEmail — link interno de triagem", () => {
  it("inclui o link quando recebe a URL do painel", () => {
    const html = renderTeamEmail(
      ticket(),
      cfg,
      "https://exemplo.test/dashboard/tickets",
    );
    expect(html).toContain('href="https://exemplo.test/dashboard/tickets"');
    expect(html).toContain("Abrir a triagem no painel");
  });

  it("sem URL, nenhum botão quebrado é renderizado", () => {
    const html = renderTeamEmail(ticket(), cfg);
    expect(html).not.toContain("Abrir a triagem no painel");
    expect(html).not.toContain('href=""');
  });

  it("uma URL maliciosa no lugar do link é escapada, nunca concatenada crua", () => {
    const html = renderTeamEmail(ticket(), cfg, '"><script>alert(1)</script>');
    expect(html).not.toContain("<script>");
  });
});
