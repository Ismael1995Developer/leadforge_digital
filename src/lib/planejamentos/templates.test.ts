import { describe, expect, it } from "vitest";
import {
  instanceTasksFromTemplate,
  preselectedTemplateId,
  templatePreview,
  type ProjectTemplateDTO,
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

function template(
  overrides: Partial<ProjectTemplateDTO> = {},
): ProjectTemplateDTO {
  return {
    id: "t1",
    name: "Integração",
    description: null,
    active: true,
    isDefault: false,
    complexity: null,
    tasks: [
      {
        id: "i1",
        ...task("DEVELOPMENT", 480),
        position: 0,
      },
    ],
    taskCount: 1,
    totalTaskMinutes: 480,
    ...overrides,
  };
}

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
});

describe("instanceTasksFromTemplate", () => {
  it("copia os itens sem id nem posição — vira ponto de partida editável", () => {
    expect(instanceTasksFromTemplate(template())).toEqual([
      {
        stageCode: "DEVELOPMENT",
        title: "Tarefa DEVELOPMENT",
        description: null,
        estimatedMinutes: 480,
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
