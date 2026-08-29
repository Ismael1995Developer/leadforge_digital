import { describe, it, expect } from "vitest";
import { createTaskTagSchema } from "./validation";
import { TASK_TAG_COLORS } from "./constants";

describe("createTaskTagSchema", () => {
  it("aceita nome válido sem cor (cor é opcional, atribuída no create)", () => {
    const result = createTaskTagSchema.safeParse({ name: "Financeiro" });
    expect(result.success).toBe(true);
  });

  it("aceita uma cor da allowlist", () => {
    const result = createTaskTagSchema.safeParse({
      name: "Urgente",
      color: TASK_TAG_COLORS[0],
    });
    expect(result.success).toBe(true);
  });

  it("rejeita cor fora da allowlist — nunca hex/CSS arbitrário do cliente", () => {
    const result = createTaskTagSchema.safeParse({
      name: "Urgente",
      color: "#ffffff",
    });
    expect(result.success).toBe(false);
  });

  it("rejeita nome vazio", () => {
    const result = createTaskTagSchema.safeParse({ name: "   " });
    expect(result.success).toBe(false);
  });

  it("rejeita nome maior que 40 caracteres", () => {
    const result = createTaskTagSchema.safeParse({ name: "a".repeat(41) });
    expect(result.success).toBe(false);
  });
});
