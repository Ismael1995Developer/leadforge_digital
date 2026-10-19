import { describe, expect, it } from "vitest";
import {
  BOLTEN_PROVIDER_DEFINITION,
  createProviderRegistry,
  deriveProviderMode,
  executionFor,
  getProviderDefinition,
  normalizeProviderKey,
  POSTIZ_PROVIDER_DEFINITION,
  providerCostProfile,
  providerRegistry,
  validateProviderDefinition,
} from "./registry";
import { decideProviderOperation } from "./status";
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
  it("conhece o Bolten (fila legada) e o Postiz (pausa interna)", () => {
    expect(providerRegistry.list().map((d) => d.key)).toEqual([
      "BOLTEN",
      "POSTIZ",
    ]);
    expect(BOLTEN_PROVIDER_DEFINITION.legacyQueue?.env).toBe("BOLTEN_QUEUE");
  });

  it("busca ignora maiúsculas e espaços; desconhecido devolve null", () => {
    expect(getProviderDefinition(" bolten ")?.key).toBe("BOLTEN");
    expect(getProviderDefinition("Bolten")?.key).toBe("BOLTEN");
    expect(getProviderDefinition("postiz")?.key).toBe("POSTIZ");
    expect(getProviderDefinition("umami")).toBeNull();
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

describe("Postiz no registry (5B.6.1)", () => {
  const def = POSTIZ_PROVIDER_DEFINITION;
  const bound = { externalRef: "group-1" };

  it("pausa interna: SUSPEND/REACTIVATE por API (sem rede), sem PROVISION nem CANCEL", async () => {
    expect(def.capabilities).toEqual({ SUSPEND: "API", REACTIVATE: "API" });
    expect(def.cancelFallback).toBe("SUSPEND");
    const adapter = def.adapter!();
    expect(adapter.isConfigured()).toBe(true);
    await expect(
      adapter.suspend!("group-1", { idempotencyKey: "op", requestId: "r" }),
    ).resolves.toBeUndefined();
    expect(adapter.provision).toBeUndefined();
    expect(adapter.cancel).toBeUndefined();
  });

  it("suspenso e cancelado pausam; somente leitura e aguardando pagamento mantêm; nunca cria conta", () => {
    const decide = (
      lifecycle: Parameters<typeof decideProviderOperation>[0]["lifecycle"],
      over: Partial<Parameters<typeof decideProviderOperation>[0]> = {},
    ) =>
      decideProviderOperation({
        def,
        lifecycle,
        binding: bound,
        lastApplied: null,
        pending: null,
        wanted: true,
        ...over,
      });
    expect(decide("SUSPENDED")).toMatchObject({
      create: "SUSPEND",
      execution: "API",
    });
    expect(decide("CANCELLED")).toMatchObject({
      create: "SUSPEND",
      execution: "API",
    });
    expect(decide("READ_ONLY")).toMatchObject({ create: null, cancel: null });
    expect(decide("AWAITING_PAYMENT")).toMatchObject({
      create: null,
      cancel: null,
    });
    expect(decide("ACTIVE", { lastApplied: "SUSPEND" })).toMatchObject({
      create: "REACTIVATE",
    });
    // Sem grupo vinculado: nada de PROVISION automático.
    expect(decide("ACTIVE", { binding: null })).toMatchObject({
      create: null,
      unsupported: "PROVISION",
    });
  });

  it("perfil de custo: dia pausado continua custando; assinatura já existente; sem perfil = não configurado", () => {
    expect(providerCostProfile("postiz")).toMatchObject({
      status: "CONFIGURED",
      profile: { offDaysBillable: true, realCost: { kind: "SUBSCRIPTION" } },
    });
    expect(providerCostProfile("BOLTEN")).toMatchObject({
      profile: {
        offDaysBillable: false,
        realCost: { kind: "COMPETENCE_PAYABLE", toolName: "Repasse Bolten" },
      },
    });
    expect(providerCostProfile("UMAMI")).toEqual({
      status: "NOT_CONFIGURED",
      reason: "UNREGISTERED",
    });
    const semPerfil = createProviderRegistry([{ ...base, key: "GOOGLE_ADS" }]);
    expect(providerCostProfile("GOOGLE_ADS", semPerfil)).toEqual({
      status: "NOT_CONFIGURED",
      reason: "NO_PROFILE",
    });
  });
});
