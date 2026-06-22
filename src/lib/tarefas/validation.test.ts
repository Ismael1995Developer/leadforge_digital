import { describe, it, expect } from "vitest";
import {
  createTaskSchema,
  updateTaskSchema,
  moveTaskSchema,
} from "./validation";

describe("createTaskSchema", () => {
  it("aceita tarefa mínima (só título)", () => {
    expect(
      createTaskSchema.safeParse({ title: "Ligar para o cliente" }).success,
    ).toBe(true);
  });

  it("exige título com ao menos 2 caracteres", () => {
    expect(createTaskSchema.safeParse({ title: "x" }).success).toBe(false);
  });

  it("normaliza strings vazias e aceita checklist", () => {
    const r = createTaskSchema.safeParse({
      title: "Postar conteúdo",
      description: "",
      checklist: [
        { text: "Escrever copy", done: false },
        { text: "Aprovar arte", done: true },
      ],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.description).toBeUndefined();
      expect(r.data.checklist).toHaveLength(2);
    }
  });

  it("rejeita status e prioridade inválidos", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", status: "XPTO" }).success,
    ).toBe(false);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", priority: "ALTA" }).success,
    ).toBe(false);
  });

  it("valida data de prazo", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", dueDate: "2026-06-30" })
        .success,
    ).toBe(true);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", dueDate: "amanhã" })
        .success,
    ).toBe(false);
  });
});

describe("updateTaskSchema", () => {
  it("permite atualização parcial", () => {
    expect(updateTaskSchema.safeParse({ status: "DONE" }).success).toBe(true);
  });
});

describe("moveTaskSchema", () => {
  it("aceita status + posição válidos", () => {
    expect(
      moveTaskSchema.safeParse({ status: "IN_PROGRESS", position: 2 }).success,
    ).toBe(true);
  });
  it("rejeita posição negativa", () => {
    expect(
      moveTaskSchema.safeParse({ status: "TODO", position: -1 }).success,
    ).toBe(false);
  });
});
