import { describe, expect, it } from "vitest";
import {
  aiModelInputSchema,
  costCents,
  providerKeyConfigured,
} from "./catalog";

const valid = {
  provider: "anthropic",
  modelId: "claude-haiku-5-5",
  label: "Rápido",
  inputCentsPerMTok: 500,
  outputCentsPerMTok: 2500,
  packages: ["plus", "premium"],
  active: true,
};

describe("catálogo de modelos de IA (027.1)", () => {
  it("custo arredonda para cima, nunca subcobra fração de centavo", () => {
    expect(costCents(valid, { input: 0, output: 0 })).toBe(0);
    expect(costCents(valid, { input: 1, output: 0 })).toBe(1);
    expect(costCents(valid, { input: 1_000_000, output: 0 })).toBe(500);
    expect(costCents(valid, { input: 200_000, output: 100_000 })).toBe(350);
    expect(() => costCents(valid, { input: -1, output: 0 })).toThrow();
    expect(() => costCents(valid, { input: 1.5, output: 0 })).toThrow();
  });

  it("valida o modelo e recusa campo extra, provedor e plano desconhecidos", () => {
    const ok = (v: unknown) => aiModelInputSchema.safeParse(v).success;
    expect(ok(valid)).toBe(true);
    expect(ok({ ...valid, apiKey: "sk-123" })).toBe(false);
    expect(ok({ ...valid, provider: "outro" })).toBe(false);
    expect(ok({ ...valid, packages: ["gold"] })).toBe(false);
    expect(ok({ ...valid, packages: ["plus", "plus"] })).toBe(false);
    expect(ok({ ...valid, inputCentsPerMTok: -1 })).toBe(false);
    expect(ok({ ...valid, modelId: "x y" })).toBe(false);
  });

  it("a chave do provedor só é lida do ambiente", () => {
    expect(providerKeyConfigured("anthropic", {})).toBe(false);
    expect(
      providerKeyConfigured("anthropic", { ANTHROPIC_API_KEY: "  " }),
    ).toBe(false);
    expect(providerKeyConfigured("openai", { OPENAI_API_KEY: "sk" })).toBe(
      true,
    );
  });
});
