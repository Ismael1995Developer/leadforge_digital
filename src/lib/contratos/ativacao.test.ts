import { describe, it, expect } from "vitest";
import { computeDueDate, mapTemplateDependenciesToTasks } from "./ativacao";

describe("computeDueDate", () => {
  it("D+0 retorna a própria data de início", () => {
    const start = new Date("2026-08-01T00:00:00.000Z");
    expect(computeDueDate(start, 0).toISOString()).toBe(start.toISOString());
  });

  it("soma dias corridos", () => {
    const start = new Date("2026-08-01T00:00:00.000Z");
    expect(computeDueDate(start, 10).toISOString()).toBe(
      "2026-08-11T00:00:00.000Z",
    );
  });

  it("atravessa virada de mês corretamente", () => {
    const start = new Date("2026-08-25T00:00:00.000Z");
    expect(computeDueDate(start, 10).toISOString()).toBe(
      "2026-09-04T00:00:00.000Z",
    );
  });
});

describe("mapTemplateDependenciesToTasks", () => {
  it("sem dependências, retorna vazio", () => {
    const templates = [{ id: "t1", dependsOnId: null }];
    expect(mapTemplateDependenciesToTasks(templates, new Map())).toEqual([]);
  });

  it("resolve a dependência de template pra dependência de task", () => {
    const templates = [
      { id: "t1", dependsOnId: null },
      { id: "t2", dependsOnId: "t1" },
    ];
    const map = new Map([
      ["t1", "task-1"],
      ["t2", "task-2"],
    ]);
    expect(mapTemplateDependenciesToTasks(templates, map)).toEqual([
      { taskId: "task-2", dependsOnTaskId: "task-1" },
    ]);
  });

  it("ignora dependência cujo template de origem não gerou task (ex.: sem template correspondente)", () => {
    const templates = [{ id: "t2", dependsOnId: "t1-inexistente" }];
    const map = new Map([["t2", "task-2"]]);
    expect(mapTemplateDependenciesToTasks(templates, map)).toEqual([]);
  });
});
