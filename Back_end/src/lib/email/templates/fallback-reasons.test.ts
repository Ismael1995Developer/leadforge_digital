import { describe, expect, it } from "vitest";
import {
  classifyTemplateFallbackError,
  isQuietTemplateFallback,
} from "./fallback-reasons";

describe("fallback reasons", () => {
  it("NOT_FOUND/INACTIVE são silenciosos", () => {
    expect(isQuietTemplateFallback("OVERRIDE_NOT_FOUND")).toBe(true);
    expect(isQuietTemplateFallback("OVERRIDE_INACTIVE")).toBe(true);
    expect(isQuietTemplateFallback("INTERPOLATION_ERROR")).toBe(false);
  });

  it("classifica erros sem depender de PII", () => {
    expect(
      classifyTemplateFallbackError(new Error("Variável não permitida")),
    ).toBe("INTERPOLATION_ERROR");
    expect(
      classifyTemplateFallbackError(new Error("Informe apenas o fragmento")),
    ).toBe("SANITIZATION_ERROR");
    expect(
      classifyTemplateFallbackError(new Error("Corpo do template ficou vazio")),
    ).toBe("INVALID_TEMPLATE");
    expect(classifyTemplateFallbackError(new Error("boom db"))).toBe(
      "RESOLUTION_ERROR",
    );
  });
});
