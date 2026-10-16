/**
 * Mapeamento featureKey ↔ provider (PR 5A.10).
 *
 * `ExternalAddon.featureKey` é a capability COMERCIAL (neutra, white-label) e
 * `ExternalAddon.provider` é quem a entrega. O registry diz o que cada
 * provider aceita; aqui ficam as regras de cadastro do add-on:
 *
 *  - provider NÃO registrado: válido, só como catálogo de custo (nenhuma
 *    operação externa nasce dele);
 *  - provider registrado com `featureKeys` fechadas: a chave tem de estar na
 *    lista;
 *  - provider registrado e novo: a chave é NEUTRA — não carrega o nome do
 *    fornecedor (trocar de provider no futuro não pode exigir renomear a
 *    capability nem reescrever entitlements);
 *  - provider com fila legada (Bolten): as regras são as do próprio catálogo
 *    (`bolten-catalog`), e as chaves `bolten.*` são histórico imutável.
 */

import { currentProviderRegistry, type ProviderRegistry } from "./registry";

export interface ProviderMappingIssue {
  path: "featureKey" | "provider";
  message: string;
}

const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function providerMappingIssue(
  input: { provider: string; featureKey: string },
  registry: ProviderRegistry = currentProviderRegistry(),
): ProviderMappingIssue | null {
  const def = registry.get(input.provider);
  if (!def || def.legacyQueue) return null;

  const featureKey = input.featureKey.trim().toLowerCase();
  if (def.featureKeys && !def.featureKeys.includes(featureKey)) {
    return {
      path: "featureKey",
      message: `Recurso fora da lista deste fornecedor. Use: ${def.featureKeys.join(", ")}.`,
    };
  }
  if (squash(featureKey).startsWith(squash(def.key))) {
    return {
      path: "featureKey",
      message:
        "Use uma capability neutra, sem o nome do fornecedor (ex.: crm.usuarios): o cliente compra o recurso, não o fornecedor.",
    };
  }
  return null;
}
