/**
 * Registry de providers (PR 5A) — a ÚNICA fonte do que cada provider sabe
 * fazer. Fora daqui e dos adapters não pode existir `if (provider === "X")`.
 *
 * Provider desconhecido continua podendo existir como `ExternalAddon` de
 * custo, mas não gera nenhuma operação externa (`getProviderDefinition` →
 * `null`).
 */

import { BOLTEN_CATALOG } from "@backend/lib/external-addons/bolten-catalog";
import {
  BOLTEN_REPASSE_CATEGORY,
  BOLTEN_REPASSE_TOOL_NAME,
} from "@backend/lib/external-addons/bolten-repasse";
import { PostizProvider } from "@backend/lib/social-publications/postiz-provider";
import { postizInternalAdapter } from "./postiz-interno";
import type {
  ProviderCapability,
  ProviderCostProfile,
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
  if (def.legacyQueue && !/^[A-Z][A-Z0-9_]{1,63}$/.test(def.legacyQueue.env)) {
    problems.push(
      `${def.key}: legacyQueue.env precisa ser um nome de variável.`,
    );
  }
  if (def.cost && !def.cost.realCost.toolName.trim()) {
    problems.push(
      `${def.key}: o custo real exige a ferramenta correspondente.`,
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
 * Bolten: fila própria legada (`BoltenProjectAction`) até o cutover (5B.1).
 * `BOLTEN_QUEUE` escolhe quem manda — `legacy` (padrão), `shadow` ou
 * `framework` (ver `legacy-queue.ts`). Custo: dia desligado NÃO conta e o real
 * é UMA conta a pagar "Repasse Bolten" por competência (4D.2).
 */
export const BOLTEN_PROVIDER_DEFINITION: ProviderDefinition = {
  key: "BOLTEN",
  displayName: "Bolten",
  legacyQueue: {
    env: "BOLTEN_QUEUE",
    hint: "As ações do Bolten seguem na tela Configurações → Precificação → Custos externos → Ações Bolten.",
  },
  // Lista histórica (imutável): validada pelas regras do próprio catálogo.
  featureKeys: BOLTEN_CATALOG.map((entry) => entry.featureKey),
  capabilities: { SUSPEND: "MANUAL", REACTIVATE: "MANUAL" },
  boundBaseline: "ON",
  cancelFallback: "SUSPEND",
  manualInstructions: {
    SUSPEND: "Desativar o projeto do cliente na Bolten (Área do Parceiro).",
    REACTIVATE: "Reativar o projeto do cliente na Bolten (Área do Parceiro).",
  },
  cost: {
    offDaysBillable: false,
    realCost: {
      kind: "COMPETENCE_PAYABLE",
      toolName: BOLTEN_REPASSE_TOOL_NAME,
      category: BOLTEN_REPASSE_CATEGORY,
    },
  },
  usage: "CONTRACTED_UNITS_OF_LINKED",
};

/**
 * Postiz (5B.6): SUSPEND/REACTIVATE INTERNOS — a pausa é o estado aplicado na
 * fila, respeitado pelo dispatcher de publicações; nenhuma chamada ao Postiz.
 * Sem PROVISION automático (o grupo é vinculado à mão) e sem CANCEL (cai em
 * SUSPEND). Só age com POSTIZ em `PROVIDER_OPERATIONS_ENABLED`: lista vazia =
 * efeito zero. Custo: assinatura da agência com teto — dia pausado continua
 * custando (o plano é pago de qualquer jeito).
 */
export const POSTIZ_PROVIDER_DEFINITION: ProviderDefinition = {
  key: "POSTIZ",
  displayName: "Postiz",
  capabilities: { SUSPEND: "API", REACTIVATE: "API" },
  adapter: postizInternalAdapter,
  boundBaseline: "ON",
  cancelFallback: "SUSPEND",
  manualInstructions: {},
  cost: {
    offDaysBillable: true,
    realCost: { kind: "SUBSCRIPTION", toolName: "Postiz" },
  },
  usage: "PROVIDER_CHANNELS",
  credentialConfigured: () => new PostizProvider().isConfigured(),
};

/** Registry de produção. Provider novo entra aqui (checklist do onboarding). */
export const providerRegistry: ProviderRegistry = createProviderRegistry([
  BOLTEN_PROVIDER_DEFINITION,
  POSTIZ_PROVIDER_DEFINITION,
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

export type ProviderCostResolution =
  | {
      status: "CONFIGURED";
      def: ProviderDefinition;
      profile: ProviderCostProfile;
    }
  | {
      /** Nunca vira custo zero: a tela e a apuração mostram "não configurado". */
      status: "NOT_CONFIGURED";
      reason: "UNREGISTERED" | "NO_PROFILE";
    };

/** Perfil de custo do provider, ou o motivo de não haver (5B.2.1). */
export function providerCostProfile(
  provider: string | null | undefined,
  registry: ProviderRegistry = currentProviderRegistry(),
): ProviderCostResolution {
  const def = registry.get(provider);
  if (!def) return { status: "NOT_CONFIGURED", reason: "UNREGISTERED" };
  if (!def.cost) return { status: "NOT_CONFIGURED", reason: "NO_PROFILE" };
  return { status: "CONFIGURED", def, profile: def.cost };
}
