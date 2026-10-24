import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderDocumentPdf } from "@backend/lib/relatorios/report-pdf";
import {
  buildProjectDocumentation,
  projectDocumentationFileName,
  projectDocumentationTitle,
  type ProjectDocumentationSource,
  type ProjectDocumentationTask,
} from "./project-documentation";

const BETA_DONE = new Date("2026-10-20T18:00:00.000Z");

function task(
  over: Partial<ProjectDocumentationTask> = {},
): ProjectDocumentationTask {
  return {
    title: "Tarefa",
    description: null,
    outcome: null,
    status: "DONE",
    done: true,
    stageCode: "DEVELOPMENT",
    estimatedMinutes: null,
    isCritical: false,
    stageOutcome: null,
    ...over,
  };
}

function source(
  over: Partial<ProjectDocumentationSource> = {},
): ProjectDocumentationSource {
  return {
    brandName: "MyFamily",
    clientName: "Cliente Exemplo Ltda",
    plan: {
      name: "Integração Financeira",
      planningRevision: 2,
      problemStatement: "Equipe atende inadimplente sem saber.",
      objective: "Mostrar a situação financeira antes do atendimento.",
      description: null,
      scopeIn: "- Integração com o financeiro\n- Consulta à base de clientes",
      scopeOut: "- Bloqueio automático de atendimento",
      executionStrategy: "Entregas semanais.",
      complexity: "MEDIUM",
      qaPlan: "Testes com clientes fictícios.",
      criticalPathSummary: null,
      startDate: new Date("2026-10-05T12:00:00.000Z"),
      endDate: new Date("2026-10-20T12:00:00.000Z"),
      betaActive: true,
      betaDays: 10,
      warrantyDays: 30,
      warrantyDaysSnapshot: 30,
    },
    stages: [
      {
        code: "BACKLOG",
        label: "Backlog / Levantamento",
        status: "DONE",
        startedAt: new Date("2026-10-05T12:00:00.000Z"),
        completedAt: new Date("2026-10-06T12:00:00.000Z"),
      },
      {
        code: "BETA",
        label: "Beta / Homologação",
        status: "DONE",
        startedAt: new Date("2026-10-10T12:00:00.000Z"),
        completedAt: BETA_DONE,
      },
      {
        code: "WARRANTY",
        label: "Garantia",
        status: "IN_PROGRESS",
        startedAt: BETA_DONE,
        completedAt: null,
      },
    ],
    tasks: [
      task({
        title: "Mapear sistemas",
        stageCode: "BACKLOG",
        description: "Levantar APIs do financeiro.",
        outcome: "API REST disponível com token.",
        estimatedMinutes: 120,
      }),
      task({
        title: "Desenho da integração",
        stageCode: "PLANNING",
        outcome: "Fila com reprocessamento.",
        estimatedMinutes: 240,
        isCritical: true,
      }),
      task({ title: "Implementar consulta", estimatedMinutes: 480 }),
      task({
        title: "Ideia descartada",
        status: "CANCELLED",
        done: false,
        estimatedMinutes: 600,
      }),
      task({
        title: "Homologar com o cliente",
        stageCode: "BETA",
        stageOutcome: "APPROVED",
        outcome: "Cliente aprovou sem ajustes.",
      }),
    ],
    risks: [
      {
        title: "API instável",
        probability: "MEDIUM",
        impact: "HIGH",
        mitigation: "Cache local.",
        contingencyPlan: null,
      },
    ],
    dependencies: [
      { type: "ACCESS", name: "Acesso ao ERP", critical: true },
      { type: "PEOPLE", name: "Contador interno", critical: false },
    ],
    betaCompletedAt: BETA_DONE,
    generatedAt: BETA_DONE,
    ...over,
  };
}

const titles = (src: ProjectDocumentationSource) =>
  buildProjectDocumentation(src).sections.map((s) =>
    "title" in s ? s.title : s.type,
  );

describe("buildProjectDocumentation", () => {
  it("segue a ordem do projeto: definição, tarefas do Backlog, planejamento e demais etapas", () => {
    expect(titles(source())).toEqual([
      "Resumo",
      "Etapas do projeto",
      "Definição do projeto",
      "Tarefas — Backlog / Levantamento",
      "Planejamento técnico",
      "Riscos",
      "Dependências",
      "Tarefas — Planejamento técnico",
      "Tarefas — Desenvolvimento",
      "Tarefas — Beta / Homologação",
    ]);
  });

  it("deixa tarefa cancelada de fora, inclusive da soma de horas estimadas", () => {
    const doc = buildProjectDocumentation(source());
    const json = JSON.stringify(doc);
    expect(json).not.toContain("Ideia descartada");

    const resumo = doc.sections[0];
    if (resumo.type !== "kpis") throw new Error("Resumo deveria ser kpis");
    const kpi = (label: string) => resumo.items.find((i) => i.label === label);
    expect(kpi("Horas estimadas")?.value).toBe("14 h");
    expect(kpi("Tarefas concluídas")?.value).toBe("4 de 4");
    expect(kpi("Garantia")).toMatchObject({
      value: "30 dias",
      hint: "até 19/11/2026",
    });
  });

  it("nunca leva valor em R$ nem dependência irrelevante ao Client", () => {
    const json = JSON.stringify(buildProjectDocumentation(source()));
    expect(json).not.toContain("R$");
    expect(json).toContain("Acesso ao ERP");
    expect(json).not.toContain("Contador interno");
  });

  it("usa os rótulos de descrição/resultado da etapa e o veredito do Beta", () => {
    const doc = buildProjectDocumentation(source());
    const section = (title: string) => {
      const s = doc.sections.find((x) => "title" in x && x.title === title);
      if (s?.type !== "text") throw new Error(`Seção ${title} ausente`);
      return s;
    };

    const backlog = section("Tarefas — Backlog / Levantamento").entries[0];
    expect(backlog.fields.map((f) => f.label)).toEqual([
      "Levantamento / ideia",
      "Conclusões do levantamento",
    ]);

    const planning = section("Tarefas — Planejamento técnico").entries[0];
    expect(planning.meta).toBe("Concluído · Estimativa: 4 h · Caminho crítico");
    // Campo vazio não aparece.
    expect(planning.fields.map((f) => f.label)).toEqual([
      "Plano / decisão técnica",
    ]);

    const beta = section("Tarefas — Beta / Homologação").entries[0];
    expect(beta.meta).toBe("Concluído · Resultado: Aprovado");
  });

  it("texto em lista vira linhas sem o marcador", () => {
    const doc = buildProjectDocumentation(source());
    const def = doc.sections.find(
      (s) => "title" in s && s.title === "Definição do projeto",
    );
    if (def?.type !== "text") throw new Error("Definição ausente");
    expect(
      def.entries[0].fields.find((f) => f.label === "Escopo incluído")?.lines,
    ).toEqual(["Integração com o financeiro", "Consulta à base de clientes"]);
  });

  it("projeto interno: sem linha de cliente e definição vazia não vira seção", () => {
    const src = source({ clientName: null });
    src.plan = {
      ...src.plan,
      problemStatement: null,
      objective: null,
      scopeIn: null,
      scopeOut: null,
      executionStrategy: null,
      complexity: null,
    };
    const doc = buildProjectDocumentation(src);
    expect(doc.headerLines.some((l) => l.startsWith("Cliente"))).toBe(false);
    expect(titles(src)).not.toContain("Definição do projeto");
    const resumo = doc.sections[0];
    if (resumo.type !== "kpis") throw new Error("Resumo deveria ser kpis");
    expect(resumo.items[0]).toEqual({
      label: "Cliente",
      value: "Projeto interno",
    });
  });

  it("tarefa sem etapa (legado) aparece em Outras tarefas", () => {
    const src = source({
      tasks: [task({ title: "Sem etapa", stageCode: null, outcome: "Ok" })],
    });
    expect(titles(src).at(-1)).toBe("Outras tarefas");
  });
});

describe("nome e título do arquivo", () => {
  it("slug sem acento + data da conclusão do Beta no fuso de São Paulo", () => {
    expect(
      projectDocumentationFileName(
        "Integração Financeira / BC",
        new Date("2026-10-21T02:00:00.000Z"),
      ),
    ).toBe("documentacao-integracao-financeira-bc-2026-10-20.pdf");
    expect(projectDocumentationFileName("!!!", BETA_DONE)).toBe(
      "documentacao-projeto-2026-10-20.pdf",
    );
    expect(projectDocumentationTitle(" Portal ")).toBe(
      "Documentação do projeto — Portal",
    );
  });
});

describe("renderDocumentPdf", () => {
  it("gera PDF válido, quebra páginas e tolera emoji e texto longo", async () => {
    const longo = "Linha de texto bem comprida para forçar quebra. ".repeat(40);
    const src = source({
      tasks: Array.from({ length: 30 }, (_, i) =>
        task({ title: `Tarefa ${i} 🚀`, description: longo, outcome: longo }),
      ),
    });
    const bytes = await renderDocumentPdf(buildProjectDocumentation(src));
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(3);
    expect(pdf.getTitle()).toBe(
      "Documentação do projeto — Integração Financeira",
    );
  });
});
