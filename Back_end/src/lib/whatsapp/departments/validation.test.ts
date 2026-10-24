import { describe, expect, it } from "vitest";
import { createDepartmentSchema, updateDepartmentSchema } from "./validation";
import { DEPARTMENT_COLORS, DEPARTMENT_ICONS } from "./constants";

describe("createDepartmentSchema", () => {
  it("aceita o mínimo: space + name", () => {
    const parsed = createDepartmentSchema.safeParse({
      space: "marketing",
      name: "Comercial",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejeita nome vazio", () => {
    const parsed = createDepartmentSchema.safeParse({
      space: "marketing",
      name: "",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita nome maior que 60 caracteres", () => {
    const parsed = createDepartmentSchema.safeParse({
      space: "marketing",
      name: "a".repeat(61),
    });
    expect(parsed.success).toBe(false);
  });

  it("descrição vazia vira undefined (não obrigatória)", () => {
    const parsed = createDepartmentSchema.safeParse({
      space: "marketing",
      name: "Comercial",
      description: "   ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.description).toBeUndefined();
  });

  it("só aceita cor e ícone da paleta permitida", () => {
    expect(
      createDepartmentSchema.safeParse({
        space: "marketing",
        name: "Comercial",
        color: DEPARTMENT_COLORS[0],
        icon: DEPARTMENT_ICONS[0],
      }).success,
    ).toBe(true);

    expect(
      createDepartmentSchema.safeParse({
        space: "marketing",
        name: "Comercial",
        color: "#123456",
      }).success,
    ).toBe(false);

    expect(
      createDepartmentSchema.safeParse({
        space: "marketing",
        name: "Comercial",
        icon: "Rocket",
      }).success,
    ).toBe(false);
  });

  it("rejeita order negativo", () => {
    const parsed = createDepartmentSchema.safeParse({
      space: "marketing",
      name: "Comercial",
      order: -1,
    });
    expect(parsed.success).toBe(false);
  });
});

describe("updateDepartmentSchema", () => {
  it("aceita objeto vazio (patch parcial)", () => {
    expect(updateDepartmentSchema.safeParse({}).success).toBe(true);
  });

  it("não tem campo slug — nunca editável por esta rota", () => {
    const parsed = updateDepartmentSchema.safeParse({ slug: "outra-coisa" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect((parsed.data as Record<string, unknown>).slug).toBeUndefined();
    }
  });

  it("descrição vazia vira null (limpa o campo, diferente de undefined)", () => {
    const parsed = updateDepartmentSchema.safeParse({ description: "  " });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.description).toBeNull();
  });

  it("aceita active:false pra arquivar via PATCH genérico", () => {
    const parsed = updateDepartmentSchema.safeParse({ active: false });
    expect(parsed.success).toBe(true);
  });
});
