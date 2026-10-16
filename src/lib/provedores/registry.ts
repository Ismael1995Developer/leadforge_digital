/**
 * Registry de providers (PR 5A) — a ÚNICA fonte do que cada provider sabe
 * fazer. Fora daqui e dos adapters não pode existir `if (provider === "X")`.
 *
 * Provider desconhecido continua podendo existir como `ExternalAddon` de
 * custo, mas não gera nenhuma operação externa (`getProviderDefinition` →
 * `null`).
 */

import { BOLTEN_CATALOG } from "@/lib/external-addons/bolten-catalog";
import type {
  ProviderCapability,
  ProviderDefinition,
  ProviderDerivedMode,
  ProviderExecution,
  ProviderOperationKind,
} from "./types";
import { PROVIDER_OPERATION_KINDS } from "./types";

const ADAPTER_METHOD: Record<ProviderCapability, string> = {
  PROVISION: "provision",
  SUSPEND: "suspend",
  REACTIVATE: "reactivate",
  CANCEL: "cancel",
  READ_STATUS: "readStatus",
};

/** Normaliza o texto livre de `ExternalAddon.provider` para a chave. */
export function normalizeProviderKey(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase();
}

/** Problemas de consistência de UMA definição (vazio = válida). */
export function validateProviderDefinition(def: ProviderDefinition): string[] {
  const problems: string[] = [];
  if (!def.key || def.key !== normalizeProviderKey(def.key)) {
    problems.push(`${def.key}: chave deve estar em maiúsculas e sem espaços.`);
  }
  const entries = Object.entries(def.capabilities) as [
    ProviderCapability,
    ProviderExecution,
  ][];
  const needsAdapter = entries.some(([, mode]) => mode === "API");
  if (needsAdapter && !def.adapter) {
    problems.push(`${def.key}: capability API exige adapter.`);
  }
  const adapter = def.adapter
    ? (def.adapter() as unknown as Record<string, unknown>)
    : null;
  for (const [capability, mode] of entries) {
    const method = ADAPTER_METHOD[capability];
    const implemented = adapter ? typeof adapter[method] === "function" : false;
    if (mode === "API" && !implemented) {
      problems.push(
        `${def.key}: ${capability} é API mas o adapter não implementa ${method}().`,
      );
    }
    if (mode === "MANUAL" && implemented) {
      problems.push(
        `${def.key}: ${capability} é MANUAL mas o adapter implementa ${method}().`,
      );
    }
    if (
      mode === "MANUAL" &&
      capability !== "READ_STATUS" &&
      !def.manualInstructions[capability as ProviderOperationKind]
    ) {
      problems.push(
        `${def.key}: ${capability} manual exige texto em manualInstructions.`,
      );
    }
  }
  if (def.capabilities.READ_STATUS === "MANUAL") {
    problems.push(`${def.key}: READ_STATUS só existe via API.`);
  }
  if (def.cancelFallback === "SUSPEND" && !def.capabilities.SUSPEND) {
    problems.push(
      `${def.key}: cancelFallback SUSPEND exige a capability SUSPEND.`,
    );
  }
  return problems;
}

export interface ProviderRegistry {
  list(): readonly ProviderDefinition[];
  /** Busca pela chave ou pelo texto de `ExternalAddon.provider`. */
  get(provider: string | null | undefined): ProviderDefinition | null;
}

/** Monta um registry validado (usado pelo estático e pelos fixtures de teste). */
export function createProviderRegistry(
  definitions: readonly ProviderDefinition[],
): ProviderRegistry {
  const byKey = new Map<string, ProviderDefinition>();
  const problems: string[] = [];
  for (const def of definitions) {
    if (byKey.has(def.key)) problems.push(`${def.key}: chave duplicada.`);
    byKey.set(def.key, def);
    problems.push(...validateProviderDefinition(def));
  }
  if (problems.length > 0) {
    throw new Error(`Registry de providers inválido:\n${problems.join("\n")}`);
  }
  return {
    list: () => definitions,
    get: (provider) => byKey.get(normalizeProviderKey(provider)) ?? null,
  };
}

/** Modo global derivado: nunca é gravado, só exibido. */
export function deriveProviderMode(
  def: ProviderDefinition,
): ProviderDerivedMode {
  const modes = new Set(
    PROVIDER_OPERATION_KINDS.map((kind) => def.capabilities[kind]).filter(
      (mode): mode is ProviderExecution => mode !== undefined,
    ),
  );
  if (modes.size === 0) return "NONE";
  if (modes.size === 2) return "HYBRID";
  return modes.has("API") ? "API" : "MANUAL";
}

/** Quem executa a operação; `null` = capability não suportada. */
export function executionFor(
  def: ProviderDefinition,
  kind: ProviderOperationKind,
): ProviderExecution | null {
  return def.capabilities[kind] ?? null;
}

/**
 * Providers com fila própria legada (Bolten) vivem aqui só como registro:
 * `BoltenProjectAction` continua sendo a fila, e as ações manuais, os períodos
 * desligados e o custo 4D seguem exatamente como estão (convergência no 5B.1).
 */
export const BOLTEN_PROVIDER_DEFINITION: ProviderDefinition = {
  key: "BOLTEN",
  displayName: "Bolten",
  legacyQueue: true,
  // Lista histórica (imutável): validada pelas regras do próprio catálogo.
  featureKeys: BOLTEN_CATALOG.map((entry) => entry.featureKey),
  capabilities: { SUSPEND: "MANUAL", REACTIVATE: "MANUAL" },
  boundBaseline: "ON",
  cancelFallback: "SUSPEND",
  manualInstructions: {
    SUSPEND: "Desativar o projeto do cliente na Bolten (Área do Parceiro).",
    REACTIVATE: "Reativar o projeto do cliente na Bolten (Área do Parceiro).",
  },
};

/** Registry de produção. Provider novo entra aqui (checklist do onboarding). */
export const providerRegistry: ProviderRegistry = createProviderRegistry([
  BOLTEN_PROVIDER_DEFINITION,
]);

/** Override só para testes (undefined = registry de produção). */
let registryOverride: ProviderRegistry | undefined;

/** Registry em vigor: o de produção, ou o override injetado por um teste. */
export function currentProviderRegistry(): ProviderRegistry {
  return registryOverride ?? providerRegistry;
}

/** Só para testes: `undefined` devolve o registry de produção. */
export function setProviderRegistryForTest(
  registry: ProviderRegistry | undefined,
): void {
  registryOverride = registry;
}

export function getProviderDefinition(
  provider: string | null | undefined,
): ProviderDefinition | null {
  return currentProviderRegistry().get(provider);
}
