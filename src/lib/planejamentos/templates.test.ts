import { describe, expect, it } from "vitest";
import {
  applyManualEstimate,
  applyProjectComplexity,
  applyTaskComplexity,
  assertEstimateWithinLimit,
  draftsFromTemplate,
  draftsToTaskInputs,
  preselectedTemplateId,
  resetToSuggestion,
  suggestedMinutes,
  templateItemsFromTemplate,
  templatePreview,
  type ProjectTemplateDTO,
  type ProjectTemplateTaskDTO,
  type TemplateTaskInput,
} from "./templates";

function task(
  stageCode: TemplateTaskInput["stageCode"],
  minutes: number,
  required = true,
): TemplateTaskInput {
  return {
    stageCode,
    title: `Tarefa ${stageCode}`,
    description: null,
    estimatedMinutes: minutes,
    requiredForStageCompletion: required,
  };
}

function item(
  overrides: Partial<ProjectTemplateTaskDTO> = {},
): ProjectTemplateTaskDTO {
  return {
    id: "i1",
    position: 0,
    stageCode: "DEVELOPMENT",
    title: "Tarefa DEVELOPMENT",
    description: null,
    estimatedMinutes: 480,
    simpleEstimatedMinutes: null,
    mediumEstimatedMinutes: null,
    highEstimatedMinutes: null,
    veryHighEstimatedMinutes: null,
    requiredForStageCompletion: true,
    ...overrides,
  };
}

function template(
  overrides: Partial<ProjectTemplateDTO> = {},
): ProjectTemplateDTO {
  const tasks = overrides.tasks ?? [item()];
  return {
    id: "t1",
    name: "Integração",
    description: null,
    active: true,
    isDefault: false,
    complexity: null,
    taskCount: tasks.length,
    totalTaskMinutes: tasks.reduce((s, t) => s + t.estimatedMinutes, 0),
    ...overrides,
    tasks,
  };
}

/** Tabela do briefing: cada nível tem o SEU tempo, sem fórmula no meio. */
function tabela(): ProjectTemplateTaskDTO[] {
  return [
    item({
      id: "arq",
      stageCode: "PLANNING",
      title: "Arquitetura",
      estimatedMinutes: 120,
      simpleEstimatedMinutes: 120,
      mediumEstimatedMinutes: 240,
      highEstimatedMinutes: 480,
    }),
    item({
      id: "dev",
      stageCode: "DEVELOPMENT",
      title: "Desenvolvimento",
      estimatedMinutes: 480,
      simpleEstimatedMinutes: 480,
      mediumEstimatedMinutes: 960,
      highEstimatedMinutes: 1920,
    }),
    item({
      id: "qa",
      stageCode: "QA",
      title: "QA",
      estimatedMinutes: 120,
      simpleEstimatedMinutes: 120,
      mediumEstimatedMinutes: 240,
      highEstimatedMinutes: 360,
    }),
  ];
}

describe("suggestedMinutes", () => {
  it("cada complexidade seleciona o tempo da sua coluna", () => {
    const estimates = {
      estimatedMinutes: 60,
      simpleEstimatedMinutes: 120,
      mediumEstimatedMinutes: 240,
      highEstimatedMinutes: 480,
      veryHighEstimatedMinutes: 960,
    };
    expect(suggestedMinutes(estimates, "SIMPLE")).toBe(120);
    expect(suggestedMinutes(estimates, "MEDIUM")).toBe(240);
    expect(suggestedMinutes(estimates, "HIGH")).toBe(480);
    expect(suggestedMinutes(estimates, "VERY_HIGH")).toBe(960);
  });

  it("nível sem tempo próprio (ou sem nível) cai na estimativa padrão", () => {
    const estimates = {
      estimatedMinutes: 90,
      simpleEstimatedMinutes: null,
      mediumEstimatedMinutes: 0,
      highEstimatedMinutes: 300,
      veryHighEstimatedMinutes: null,
    };
    expect(suggestedMinutes(estimates, "SIMPLE")).toBe(90);
    expect(suggestedMinutes(estimates, "MEDIUM")).toBe(90);
    expect(suggestedMinutes(estimates, null)).toBe(90);
    expect(suggestedMinutes(estimates, "HIGH")).toBe(300);
  });
});

describe("draftsFromTemplate", () => {
  it("carrega as estimativas da complexidade escolhida", () => {
    const tarefas = template({ tasks: tabela() });
    expect(
      draftsFromTemplate(tarefas, "SIMPLE").map((d) => d.estimatedMinutes),
    ).toEqual([120, 480, 120]);
    expect(
      draftsFromTemplate(tarefas, "MEDIUM").map((d) => d.estimatedMinutes),
    ).toEqual([240, 960, 240]);
    expect(
      draftsFromTemplate(tarefas, "HIGH").map((d) => d.estimatedMinutes),
    ).toEqual([480, 1920, 360]);
  });
});

describe("applyProjectComplexity", () => {
  it("trocar a complexidade recalcula a prévia inteira", () => {
    const drafts = draftsFromTemplate(template({ tasks: tabela() }), "SIMPLE");
    const depois = applyProjectComplexity(drafts, "HIGH");
    expect(depois.map((d) => d.estimatedMinutes)).toEqual([480, 1920, 360]);
    // O rascunho anterior não foi mutado: a prévia é derivada, não estado solto.
    expect(drafts.map((d) => d.estimatedMinutes)).toEqual([120, 480, 120]);
  });

  it("não sobrescreve tempo digitado à mão nem tarefa com complexidade própria", () => {
    let drafts = draftsFromTemplate(template({ tasks: tabela() }), "SIMPLE");
    drafts = applyManualEstimate(drafts, 1, 999);
    drafts = applyTaskComplexity(drafts, 2, "HIGH", "SIMPLE");
    const depois = applyProjectComplexity(drafts, "MEDIUM");
    expect(depois.map((d) => d.estimatedMinutes)).toEqual([240, 999, 360]);
  });
});

describe("applyTaskComplexity", () => {
  it("override individual muda SÓ aquela tarefa", () => {
    const drafts = draftsFromTemplate(template({ tasks: tabela() }), "SIMPLE");
    const depois = applyTaskComplexity(drafts, 1, "HIGH", "SIMPLE");
    expect(depois.map((d) => d.estimatedMinutes)).toEqual([120, 1920, 120]);
    expect(depois.map((d) => d.complexity)).toEqual([null, "HIGH", null]);
  });

  it("voltar para 'do projeto' devolve a sugestão da complexidade do projeto", () => {
    let drafts = draftsFromTemplate(template({ tasks: tabela() }), "MEDIUM");
    drafts = applyTaskComplexity(drafts, 0, "HIGH", "MEDIUM");
    expect(drafts[0].estimatedMinutes).toBe(480);
    drafts = applyTaskComplexity(drafts, 0, null, "MEDIUM");
    expect(drafts[0]).toMatchObject({
      complexity: null,
      estimatedMinutes: 240,
    });
  });
});

describe("estimativa manual", () => {
  it("o tempo digitado prevalece e é o que vai para o projeto", () => {
    let drafts = draftsFromTemplate(template({ tasks: tabela() }), "SIMPLE");
    drafts = applyManualEstimate(drafts, 0, 75);
    drafts = applyProjectComplexity(drafts, "HIGH");
    expect(drafts[0]).toMatchObject({
      estimatedMinutes: 75,
      manualEstimate: true,
    });
    expect(draftsToTaskInputs(drafts)[0].estimatedMinutes).toBe(75);
  });

  it("a complexidade da tarefa continua registrada como referência", () => {
    let drafts = draftsFromTemplate(template({ tasks: tabela() }), "SIMPLE");
    drafts = applyTaskComplexity(drafts, 0, "HIGH", "SIMPLE");
    drafts = applyManualEstimate(drafts, 0, 75);
    expect(draftsToTaskInputs(drafts)[0]).toMatchObject({
      estimatedMinutes: 75,
      complexity: "HIGH",
    });
  });

  it("desfazer devolve a sugestão da tabela", () => {
    let drafts = draftsFromTemplate(template({ tasks: tabela() }), "MEDIUM");
    drafts = applyManualEstimate(drafts, 1, 15);
    drafts = resetToSuggestion(drafts, 1, "MEDIUM");
    expect(drafts[1]).toMatchObject({
      estimatedMinutes: 960,
      manualEstimate: false,
    });
  });
});

describe("templatePreview", () => {
  it("Planejamento e Beta vêm das horas escolhidas; as outras somam as tarefas", () => {
    const preview = templatePreview({
      tasks: [
        task("DEVELOPMENT", 480),
        task("DEVELOPMENT", 300),
        task("QA", 300),
        // Tarefa dentro do Planejamento não soma no baseline da etapa: a
        // hora de planejamento É a baseline (mesma regra da aba Horas).
        task("PLANNING", 600),
      ],
      planningMinutes: 240,
      betaReserveMinutes: 180,
    });
    const row = (code: string) => preview.rows.find((r) => r.code === code)!;
    expect(row("PLANNING")).toMatchObject({
      minutes: 240,
      taskCount: 1,
      fromSetting: true,
    });
    expect(row("DEVELOPMENT")).toMatchObject({ minutes: 780, taskCount: 2 });
    expect(row("QA")).toMatchObject({ minutes: 300, taskCount: 1 });
    expect(row("BETA")).toMatchObject({ minutes: 180, fromSetting: true });
    expect(row("CLOSING")).toMatchObject({ minutes: 0, taskCount: 0 });
    expect(preview.totalMinutes).toBe(240 + 780 + 300 + 180);
    expect(preview.taskCount).toBe(4);
  });

  it("sem tarefas, o total ainda é planejamento + reserva", () => {
    const preview = templatePreview({
      tasks: [],
      planningMinutes: 120,
      betaReserveMinutes: 120,
    });
    expect(preview.totalMinutes).toBe(240);
    expect(preview.taskCount).toBe(0);
  });

  it("Garantia é janela de atendimento: aparece, mas não soma no total", () => {
    const preview = templatePreview({
      tasks: [task("DEVELOPMENT", 600), task("WARRANTY", 300)],
      planningMinutes: 120,
      betaReserveMinutes: 60,
    });
    const garantia = preview.rows.find((r) => r.code === "WARRANTY")!;
    expect(garantia).toMatchObject({ minutes: 300, countsInTotal: false });
    expect(preview.totalMinutes).toBe(120 + 600 + 60);
  });

  it("o total do projeto acompanha a complexidade escolhida", () => {
    const modelo = template({ tasks: tabela() });
    const total = (c: Parameters<typeof draftsFromTemplate>[1]) =>
      templatePreview({
        tasks: draftsFromTemplate(modelo, c),
        planningMinutes: 240,
        betaReserveMinutes: 120,
      }).totalMinutes;
    // Planejamento e Beta vêm das horas escolhidas; Arquitetura está em
    // PLANNING, então o que muda no total é Desenvolvimento + QA.
    expect(total("SIMPLE")).toBe(240 + 480 + 120 + 120);
    expect(total("MEDIUM")).toBe(240 + 960 + 240 + 120);
    expect(total("HIGH")).toBe(240 + 1920 + 360 + 120);
  });
});

describe("assertEstimateWithinLimit", () => {
  it("aceita dentro do limite e recusa acima, citando o configurado", () => {
    expect(assertEstimateWithinLimit(2400, 2400, "Dev")).toBeNull();
    expect(assertEstimateWithinLimit(null, 2400, "Dev")).toBeNull();
    expect(assertEstimateWithinLimit(2401, 2400, "Dev")).toContain("40h");
    expect(assertEstimateWithinLimit(90.5, 2400, "Dev")).toContain("inteiros");
  });
});

describe("templateItemsFromTemplate", () => {
  it("copia os itens com a tabela de tempos, sem id nem posição", () => {
    const modelo = template({
      tasks: [item({ simpleEstimatedMinutes: 60, highEstimatedMinutes: 900 })],
    });
    expect(templateItemsFromTemplate(modelo)).toEqual([
      {
        stageCode: "DEVELOPMENT",
        title: "Tarefa DEVELOPMENT",
        description: null,
        estimatedMinutes: 480,
        simpleEstimatedMinutes: 60,
        mediumEstimatedMinutes: null,
        highEstimatedMinutes: 900,
        veryHighEstimatedMinutes: null,
        requiredForStageCompletion: true,
      },
    ]);
  });
});

describe("preselectedTemplateId", () => {
  it("o padrão ativo vence; sem padrão, o único ativo; senão, nenhum", () => {
    const padrao = template({ id: "p", isDefault: true });
    const outro = template({ id: "o" });
    expect(preselectedTemplateId([outro, padrao])).toBe("p");
    expect(preselectedTemplateId([outro])).toBe("o");
    expect(preselectedTemplateId([outro, template({ id: "x" })])).toBeNull();
    expect(
      preselectedTemplateId([template({ id: "i", active: false })]),
    ).toBeNull();
    expect(preselectedTemplateId([])).toBeNull();
  });
});
