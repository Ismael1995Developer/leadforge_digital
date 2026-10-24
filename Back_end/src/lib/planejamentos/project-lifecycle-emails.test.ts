import { describe, expect, it } from "vitest";
import { EMAIL_EVENTS } from "@backend/lib/email/events";
import {
  buildPlanningApprovalPreviewDocument,
  buildProjectCreatedPreview,
  buildProjectDocumentationPreview,
  buildProjectPlanningApprovalPreview,
  PLANNING_APPROVAL_PREVIEW_URL,
  projectCreatedEmail,
  projectDocumentationEmail,
  projectPlanningApprovalEmail,
} from "./project-lifecycle-emails";
import {
  planningApprovalDocumentFromSnapshot,
  PLANNING_APPROVAL_SECTIONS,
} from "./planning-approval-document";
import {
  buildPlanningEstimate,
  planningInvestmentRows,
} from "./planning-finance";

const norm = (s: string) => s.replace(/\s+/g, " ");
/** Texto visível (sem tags), para frases que atravessam `<span>`. */
const visible = (html: string) =>
  norm(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

describe("project.created — e-mail ao Client", () => {
  it("renderiza resumo, etapa atual, etapas e próximos passos", () => {
    const { subject, html } = buildProjectCreatedPreview("LeadForge Digital");
    const text = norm(html);

    expect(subject).toBe("Projeto iniciado — Integração CRM");
    expect(text).toContain("Projeto iniciado");
    expect(text).toContain("Integração CRM");
    expect(text).toContain(
      "Seu projeto foi registrado e entrou na etapa de levantamento.",
    );
    for (const label of [
      "Cliente",
      "Objetivo",
      "Complexidade",
      "Data de abertura",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).toContain("25/09/2026");
    expect(text).toContain("Levantamento e definição do projeto");
    expect(visible(html)).toContain("Backlog (etapa atual)");
    expect(text).toContain("Planejamento técnico");
    expect(text).toContain("Execução");
  });

  it("não aponta para o painel interno nem expõe custo", () => {
    const { html } = buildProjectCreatedPreview();
    expect(html).not.toContain("/dashboard");
    expect(html).not.toMatch(/R\$/);
  });

  it("escapa texto vindo de pessoa", () => {
    const { html } = projectCreatedEmail({
      brandName: "LeadForge",
      projectName: "<script>alert(1)</script>",
      clientName: "A & B",
      openedAt: new Date("2026-09-25T12:00:00.000Z"),
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
  });
});

describe("project.planning_approval_requested — e-mail ao Client", () => {
  const { subject, html } = buildProjectPlanningApprovalPreview("LeadForge");
  const text = norm(html);

  it("renderiza título, projeto e texto de abertura", () => {
    expect(subject).toBe("Aprovação do planejamento — Integração CRM");
    expect(text).toContain("Planejamento pronto para aprovação");
    expect(text).toContain("Integração CRM");
    expect(text).toContain("Concluímos o planejamento técnico.");
  });

  it("seções na ordem da página pública", () => {
    const order = [
      PLANNING_APPROVAL_SECTIONS.stages,
      PLANNING_APPROVAL_SECTIONS.definition,
      PLANNING_APPROVAL_SECTIONS.schedule,
      PLANNING_APPROVAL_SECTIONS.investment,
      PLANNING_APPROVAL_SECTIONS.tasks,
      PLANNING_APPROVAL_SECTIONS.risks,
      PLANNING_APPROVAL_SECTIONS.dependencies,
      PLANNING_APPROVAL_SECTIONS.qa,
    ].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("investimento: R$ 30/h × 24 h + Beta R$ 100 = R$ 820", () => {
    expect(text).toContain("R$ 30,00/h");
    expect(text).toContain("24 h");
    expect(text).toContain("R$ 720,00");
    expect(text).toContain("R$ 100,00");
    expect(text).toContain("R$ 0,00");
    expect(text).toContain("Valor total estimado");
    expect(text).toContain("R$ 820,00");
    expect(text).toContain(
      "Estimativa comercial — não gera fatura automaticamente.",
    );
  });

  it("Beta e Garantia aparecem em dias, nunca em horas", () => {
    expect(text).toContain("10 dias de monitoramento");
    expect(text).toContain("30 dias");
    expect(text).toContain("25/09/2026 → 02/10/2026");
  });

  it("atividades, riscos, dependências e QA aparecem", () => {
    expect(text).toContain("Integração SellFlux");
    expect(text).toContain("Caminho crítico");
    expect(text).toContain("Limite de envio da API do WhatsApp");
    expect(text).toContain("Probabilidade: <strong>Média</strong>");
    expect(text).toContain("Plano B:");
    expect(text).toContain("Acesso de administrador ao CRM");
    expect(text).toContain("Crítica");
    expect(text).toContain("Testes de ponta a ponta");
  });

  it("etapas: Backlog concluída, Planejamento atual", () => {
    expect(visible(html)).toContain("Backlog (concluída)");
    expect(visible(html)).toContain("Planejamento (etapa atual)");
    expect(text).toContain("Encerramento");
  });

  it("CTA de aprovação com texto de apoio", () => {
    expect(text).toContain(">Revisar e aprovar planejamento</a>");
    expect(text).toContain(
      "Você também poderá solicitar ajustes antes do início do desenvolvimento.",
    );
  });

  it("todo link leva à página pública de aprovação, nunca ao painel", () => {
    // O Client não tem acesso ao painel: valores e horas vão no e-mail e na
    // página pública do link.
    expect(html).not.toContain("/dashboard");
    const links = new Set(
      [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
    );
    expect([...links]).toEqual([PLANNING_APPROVAL_PREVIEW_URL]);
  });

  it("preview sem token real e sem recursos proibidos em e-mail", () => {
    expect(html).not.toMatch(/[a-f0-9]{64}/);
    expect(html).not.toMatch(/<script|<iframe|display:\s*grid/i);
    expect(html).not.toMatch(/<img/i);
  });

  it("política do evento preservada: NO_CC e SYSTEM_ONLY", () => {
    const ev = EMAIL_EVENTS["project.planning_approval_requested"];
    expect(ev.ccClass).toBe("NO_CC");
    expect(ev.templateCapability).toBe("SYSTEM_ONLY");
  });

  it("mesmo total do bloco de investimento da página (mesma função)", () => {
    const doc = buildPlanningApprovalPreviewDocument();
    const total = planningInvestmentRows(doc.estimate!).find((r) => r.total);
    expect(norm(total!.value)).toBe("R$ 820,00");
    expect(text).toContain(norm(total!.value));
  });

  it("snapshot antigo (só estimativa) renderiza sem seções vazias", () => {
    const doc = planningApprovalDocumentFromSnapshot(
      {
        name: "Projeto antigo",
        estimate: buildPlanningEstimate({
          plannedMinutes: 600,
          projectRate: { cents: 3000, source: "PROJECT_DEFAULT" },
          betaActive: false,
          betaDays: null,
          betaMonitoringFeeCents: null,
          warrantyDays: 30,
          extendedWarrantyFeeCents: null,
        }),
      },
      { revision: 2 },
    );
    const old = norm(
      projectPlanningApprovalEmail({
        brandName: "LeadForge",
        approvalUrl: "https://example.test/aprovar-planejamento/exemplo",
        document: doc,
      }).html,
    );
    expect(old).toContain("Projeto antigo");
    expect(old).toContain("R$ 300,00");
    expect(old).toContain("Sem período Beta");
    expect(old).not.toContain(PLANNING_APPROVAL_SECTIONS.risks);
    expect(old).not.toContain(PLANNING_APPROVAL_SECTIONS.dependencies);
    expect(old).toContain("Revisão 2");
  });
});

describe("project.documentation_delivered — e-mail ao Client", () => {
  const { subject, html } = buildProjectDocumentationPreview("MyFamily");
  const text = norm(html);

  it("resume a entrega e cita o anexo", () => {
    expect(subject).toBe("Documentação do projeto — Integração CRM");
    expect(text).toContain("Concluímos a homologação (Beta) do seu projeto.");
    expect(text).toContain("20/10/2026");
    expect(text).toContain("30 dias (até 19/11/2026)");
    expect(text).toContain("documentacao-integracao-crm-2026-10-20.pdf");
    expect(visible(html)).toContain("Garantia (etapa atual)");
  });

  it("sem custo, sem link para o painel interno", () => {
    expect(html).not.toMatch(/R\$/);
    expect(html).not.toContain("/dashboard");
  });

  it("escapa texto vindo de pessoa", () => {
    const { html: out } = projectDocumentationEmail({
      brandName: "MyFamily",
      projectName: "<b>x</b>",
      clientName: "A & B",
      betaCompletedAt: new Date("2026-10-20T15:00:00.000Z"),
      warrantyDays: 30,
      warrantyEndsAt: new Date("2026-11-19T15:00:00.000Z"),
      fileName: "<img>.pdf",
    });
    expect(out).not.toContain("<b>x</b>");
    expect(out).not.toContain("<img>");
    expect(out).toContain("A &amp; B");
  });

  it("evento ao Client, em horário comercial, preview disponível", () => {
    const ev = EMAIL_EVENTS["project.documentation_delivered"];
    expect(ev.toRole).toBe("cliente");
    expect(ev.previewSupported).toBe(true);
    expect(ev.deliveryPolicy).toBeUndefined();
  });
});
