import { describe, expect, it } from "vitest";
import {
  BOLTEN_PROVIDER_DEFINITION,
  createProviderRegistry,
  deriveProviderMode,
  executionFor,
  getProviderDefinition,
  normalizeProviderKey,
  providerRegistry,
  validateProviderDefinition,
} from "./registry";
import { makeFixtureProviders } from "./testing/fakes";
import type { ProviderDefinition } from "./types";

const base: ProviderDefinition = {
  key: "UMAMI",
  displayName: "Teste",
  capabilities: {},
  boundBaseline: "ON",
  cancelFallback: "NONE",
  manualInstructions: {},
};

describe("registry de producção", () => {
  it("só conhece o Bolten, como fila legada", () => {
    expect(providerRegistry.list().map((d) => d.key)).toEqual(["BOLTEN"]);
    expect(BOLTEN_PROVIDER_DEFINITION.legacyQueue).toBe(true);
  });

  it("busca ignora maiúsculas e espaços; desconhecido devolve null", () => {
    expect(getProviderDefinition(" bolten ")?.key).toBe("BOLTEN");
    expect(getProviderDefinition("Bolten")?.key).toBe("BOLTEN");
    expect(getProviderDefinition("postiz")).toBeNull();
    expect(getProviderDefinition("")).toBeNull();
    expect(getProviderDefinition(null)).toBeNull();
    expect(normalizeProviderKey(" x y ")).toBe("X Y");
  });
});

describe("modo derivado e execução por capability", () => {
  const f = makeFixtureProviders();

  it("deriva MANUAL, API e HYBRID das capabilities (nunca persistido)", () => {
    expect(deriveProviderMode(f.x)).toBe("MANUAL");
    expect(deriveProviderMode(f.y)).toBe("API");
    expect(deriveProviderMode(f.z)).toBe("HYBRID");
    expect(deriveProviderMode(f.postizLike)).toBe("HYBRID");
    expect(deriveProviderMode(base)).toBe("NONE");
  });

  it("execução é por operação; capability ausente devolve null", () => {
    expect(executionFor(f.z, "PROVISION")).toBe("API");
    expect(executionFor(f.z, "SUSPEND")).toBe("MANUAL");
    expect(executionFor(f.z, "CANCEL")).toBeNull();
  });
});

describe("validação do registry", () => {
  it("fixtures são válidos", () => {
    expect(() => makeFixtureProviders()).not.toThrow();
  });

  it("capability API sem adapter é recusada", () => {
    expect(
      validateProviderDefinition({ ...base, capabilities: { SUSPEND: "API" } }),
    ).toEqual(
      expect.arrayContaining([expect.stringContaining("exige adapter")]),
    );
  });

  it("API exige o método no adapter e MANUAL proíbe", () => {
    const f = makeFixtureProviders();
    const apiSemMetodo = {
      ...f.y,
      capabilities: { ...f.y.capabilities, SUSPEND: "MANUAL" as const },
      manualInstructions: { SUSPEND: "x" },
    };
    expect(validateProviderDefinition(apiSemMetodo).join()).toContain(
      "é MANUAL mas o adapter implementa suspend()",
    );
    const manualComAdapter = {
      ...f.postizLike,
      capabilities: { SUSPEND: "API" as const, CANCEL: "API" as const },
      manualInstructions: {},
    };
    expect(validateProviderDefinition(manualComAdapter).join()).toContain(
      "é API mas o adapter não implementa cancel()",
    );
  });

  it("MANUAL exige instrução; READ_STATUS só por API; fallback exige SUSPEND", () => {
    expect(
      validateProviderDefinition({
        ...base,
        capabilities: { PROVISION: "MANUAL" },
      }).join(),
    ).toContain("exige texto em manualInstructions");
    expect(
      validateProviderDefinition({
        ...base,
        capabilities: { READ_STATUS: "MANUAL" },
      }).join(),
    ).toContain("READ_STATUS só existe via API");
    expect(
      validateProviderDefinition({ ...base, cancelFallback: "SUSPEND" }).join(),
    ).toContain("cancelFallback SUSPEND exige a capability SUSPEND");
  });

  it("chave duplicada ou em minúsculas é recusada", () => {
    expect(() => createProviderRegistry([base, base])).toThrow(/duplicada/);
    expect(() => createProviderRegistry([{ ...base, key: "umami" }])).toThrow(
      /maiúsculas/,
    );
  });
});
