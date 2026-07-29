import { describe, it, expect } from "vitest";
import {
  checklistTemplateSchema,
  updateChecklistTemplateSchema,
} from "./validation";

describe("checklistTemplateSchema", () => {
  it("aceita um modelo mínimo válido", () => {
    const r = checklistTemplateSchema.safeParse({
      name: "Correção de falha",
      items: [{ text: "Reproduzir a falha" }],
    });
    expect(r.success).toBe(true);
  });

  it("exige nome com ao menos 2 caracteres", () => {
    expect(
      checklistTemplateSchema.safeParse({ name: "x", items: [{ text: "a" }] })
        .success,
    ).toBe(false);
  });

  it("exige ao menos um item", () => {
    expect(
      checklistTemplateSchema.safeParse({ name: "Modelo", items: [] })
        .success,
    ).toBe(false);
  });

  it("rejeita item com texto vazio", () => {
    expect(
      checklistTemplateSchema.safeParse({
        name: "Modelo",
        items: [{ text: "" }],
      }).success,
    ).toBe(false);
  });

  it("aceita space null (todos os espaços) ou um espaço válido", () => {
    expect(
      checklistTemplateSchema.safeParse({
        name: "Modelo",
        items: [{ text: "a" }],
        space: null,
      }).success,
    ).toBe(true);
    expect(
      checklistTemplateSchema.safeParse({
        name: "Modelo",
        items: [{ text: "a" }],
        space: "myfamily",
      }).success,
    ).toBe(true);
    expect(
      checklistTemplateSchema.safeParse({
        name: "Modelo",
        items: [{ text: "a" }],
        space: "espaco-inexistente",
      }).success,
    ).toBe(false);
  });
});

describe("updateChecklistTemplateSchema", () => {
  it("permite atualização parcial (só ativar/desativar)", () => {
    expect(
      updateChecklistTemplateSchema.safeParse({ active: false }).success,
    ).toBe(true);
  });

  it("permite atualizar só os itens", () => {
    const r = updateChecklistTemplateSchema.safeParse({
      items: [{ text: "Novo item" }],
    });
    expect(r.success).toBe(true);
  });
});
