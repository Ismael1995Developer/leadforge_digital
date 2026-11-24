import { describe, expect, it } from "vitest";
import { ruleCreateSchema, ruleUpdateSchema } from "./repository";

describe("regra de recuperação: criação e edição", () => {
  it("a criação aplica os padrões", () => {
    const r = ruleCreateSchema.parse({
      productKey: "erp_juridico",
      reason: "PAYMENT_PENDING",
      title: "t",
      body: "b",
    });
    expect(r).toMatchObject({
      channel: "INTERNAL",
      delayDays: 0,
      maxAttempts: 1,
      intervalDays: 7,
    });
  });

  it("REGRESSÃO: pausar a regra não repõe espera, tentativas, intervalo nem canal", () => {
    expect(ruleUpdateSchema.parse({ active: false })).toEqual({
      active: false,
    });
    expect(ruleUpdateSchema.parse({ title: "Novo" })).toEqual({
      title: "Novo",
    });
  });

  it("produto e motivo não mudam na edição", () => {
    expect(ruleUpdateSchema.safeParse({ reason: "CANCELED" }).success).toBe(
      false,
    );
  });
});
