import { describe, it, expect } from "vitest";
import {
  TEMPLATE_VARIABLE_REGISTRY,
  TEMPLATE_VARIABLE_MAP,
  availableCategories,
  variablesForCategories,
} from "./registry";
import { PREVIEW_FIXTURE_CONTEXT } from "./preview-fixture";
import { resolveTemplateVariables } from "./resolver";

describe("registry", () => {
  it("não tem chaves duplicadas no catálogo", () => {
    const keys = TEMPLATE_VARIABLE_REGISTRY.map((v) => v.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(TEMPLATE_VARIABLE_MAP.size).toBe(keys.length);
  });

  it("nenhum campo sensível está no catálogo", () => {
    const forbidden = [
      "password",
      "senha",
      "secret",
      "token",
      "__proto__",
      "constructor",
      "process",
    ];
    for (const v of TEMPLATE_VARIABLE_REGISTRY) {
      const lower = v.key.toLowerCase();
      for (const bad of forbidden) {
        expect(lower).not.toContain(bad);
      }
    }
  });

  it("availableCategories inclui `date` sempre, mesmo com contexto vazio", () => {
    expect(availableCategories({})).toEqual(new Set(["date"]));
  });

  it("availableCategories reflete exatamente as chaves presentes no contexto", () => {
    const cats = availableCategories({ task: {}, space: {} });
    expect(cats).toEqual(new Set(["task", "space", "date"]));
  });

  it("variablesForCategories só devolve categorias permitidas", () => {
    const grouped = variablesForCategories(["user", "date"]);
    expect(Object.keys(grouped).sort()).toEqual(["date", "user"]);
    expect(grouped.task).toBeUndefined();
  });

  it("toda variável do registry resolve sem erro contra o fixture de preview (round-trip)", () => {
    for (const v of TEMPLATE_VARIABLE_REGISTRY) {
      const result = resolveTemplateVariables(
        `{{${v.key}}}`,
        PREVIEW_FIXTURE_CONTEXT,
      );
      expect(
        result.ok,
        `variável ${v.key} deveria resolver com o fixture`,
      ).toBe(true);
    }
  });
});
