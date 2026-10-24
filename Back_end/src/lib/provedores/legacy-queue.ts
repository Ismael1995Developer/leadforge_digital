/**
 * Quem manda na fila de um provider com fila PRÓPRIA anterior ao framework
 * (Bolten, 5B.1). A variável é declarada no registry (`legacyQueue.env`;
 * Bolten: `BOLTEN_QUEUE`):
 *
 *  - `legacy` (PADRÃO): a fila antiga manda; o framework ignora o provider;
 *  - `shadow`: a fila antiga continua mandando e gravando; o planner do
 *    framework só DECIDE (sem gravar) e as decisões são comparadas;
 *  - `framework`: o framework manda (planner, confirmação, custo); a fila
 *    antiga vira histórico.
 *
 * Valor inválido → `legacy` + aviso. `framework` só vale com o provider
 * EXPLICITAMENTE em `PROVIDER_OPERATIONS_ENABLED`; sem isso → `legacy` +
 * aviso (nunca "meio framework"). Provider sem fila própria é sempre
 * `framework`.
 */

import { logWarn } from "@backend/lib/observability/logger";
import { enabledProviderPlatforms } from "./flag";
import type { ProviderDefinition } from "./types";

export type LegacyQueueMode = "legacy" | "shadow" | "framework";

const MODES: ReadonlySet<string> = new Set(["legacy", "shadow", "framework"]);

export function parseLegacyQueueMode(raw: string | null | undefined): {
  mode: LegacyQueueMode;
  invalid: boolean;
} {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "") return { mode: "legacy", invalid: false };
  if (MODES.has(value))
    return { mode: value as LegacyQueueMode, invalid: false };
  return { mode: "legacy", invalid: true };
}

/** Override só para testes, por chave de provider. */
const testOverride = new Map<string, string | null>();

/** Um aviso por motivo e valor, por processo: a leitura é frequente. */
const warned = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  void logWarn({
    scope: "provedores",
    action: "legacy-queue-flag",
    message,
  }).catch(() => undefined);
}

/** Modo EFETIVO da fila do provider agora. */
export function legacyQueueModeOf(
  def: Pick<ProviderDefinition, "key" | "legacyQueue">,
  enabled: ReadonlySet<string> = enabledProviderPlatforms(),
): LegacyQueueMode {
  if (!def.legacyQueue) return "framework";
  const raw = testOverride.has(def.key)
    ? testOverride.get(def.key)
    : process.env[def.legacyQueue.env];
  const parsed = parseLegacyQueueMode(raw);
  if (parsed.invalid) {
    warnOnce(
      `invalid:${def.key}:${raw}`,
      `${def.legacyQueue.env} com valor inválido: a fila de ${def.key} segue no modo legacy.`,
    );
    return "legacy";
  }
  if (parsed.mode === "framework" && !enabled.has(def.key)) {
    warnOnce(
      `not-enabled:${def.key}`,
      `${def.legacyQueue.env}=framework exige ${def.key} em PROVIDER_OPERATIONS_ENABLED: a fila segue no modo legacy.`,
    );
    return "legacy";
  }
  return parsed.mode;
}

/** O framework governa o provider (planner, executor, confirmação)? */
export function frameworkGoverns(
  def: Pick<ProviderDefinition, "key" | "legacyQueue">,
  enabled?: ReadonlySet<string>,
): boolean {
  return legacyQueueModeOf(def, enabled) === "framework";
}

/** Só para testes: `undefined` devolve o controle ao ambiente. */
export function setLegacyQueueModeForTest(
  key: string,
  value: string | null | undefined,
): void {
  if (value === undefined) testOverride.delete(key);
  else testOverride.set(key, value);
}
