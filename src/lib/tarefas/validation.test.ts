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

describe("tags", () => {
  it("aceita uma lista de etiquetas", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa com etiquetas",
      tags: ["urgente", "cliente-vip"],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.tags).toEqual(["urgente", "cliente-vip"]);
  });

  it("rejeita mais de 20 etiquetas", () => {
    const tags = Array.from({ length: 21 }, (_, i) => `tag${i}`);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", tags }).success,
    ).toBe(false);
  });

  it("rejeita etiqueta vazia", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", tags: [""] }).success,
    ).toBe(false);
  });
});

describe("checklist com auditoria", () => {
  it("aceita item concluído com quem/quando", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      checklist: [
        {
          text: "Publicar",
          done: true,
          completedById: "user_1",
          completedByName: "Ismael",
          completedAt: new Date().toISOString(),
        },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("aceita item sem auditoria (pendente)", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      checklist: [{ text: "Pendente", done: false }],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.checklist?.[0].completedAt).toBeUndefined();
    }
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
