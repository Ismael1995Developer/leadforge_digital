/**
 * Trava de implantação do Provider Framework (PR 5A.4).
 *
 * `PROVIDER_OPERATIONS_ENABLED` é uma LISTA EXPLÍCITA de plataformas
 * (`GOOGLE_ADS,META_ADS`). Vazia ou ausente = desligada: planner, varredura e
 * executor não leem nem gravam nada. Não existe "ligar tudo": `true`, `*` e
 * `all` não são plataformas e são ignorados — cada provider entra na lista
 * depois de o operador conferir a prévia somente leitura.
 *
 * O Bolten nunca é governado por esta trava enquanto tiver fila própria
 * (`legacyQueue`): mesmo listado, o filtro do registry o ignora.
 */

const ENV_KEY = "PROVIDER_OPERATIONS_ENABLED";

/** Override só para testes (undefined = respeitar o ambiente). */
let testOverride: readonly string[] | undefined;

/** Plataformas escritas como identificador (MAIÚSCULAS, dígitos, `_`). */
const PLATFORM_TOKEN = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Palavras de "ligar tudo" que NUNCA valem como plataforma. */
const RESERVED = new Set([
  "TRUE",
  "FALSE",
  "ALL",
  "ANY",
  "ON",
  "OFF",
  "YES",
  "NO",
  "ENABLED",
  "DISABLED",
]);

export function parseProviderOperationsFlag(
  raw: string | undefined | null,
): ReadonlySet<string> {
  const out = new Set<string>();
  if (raw == null) return out;
  for (const part of String(raw).split(/[\s,;]+/)) {
    const token = part.trim().toUpperCase();
    if (PLATFORM_TOKEN.test(token) && !RESERVED.has(token)) out.add(token);
  }
  return out;
}

export function enabledProviderPlatforms(): ReadonlySet<string> {
  if (testOverride !== undefined) return new Set(testOverride);
  return parseProviderOperationsFlag(process.env[ENV_KEY]);
}

export function providerOperationsEnabledFor(platform: string): boolean {
  return enabledProviderPlatforms().has(platform.trim().toUpperCase());
}

/** Só para testes: `undefined` devolve o controle ao ambiente. */
export function setEnabledProviderPlatformsForTest(
  value: readonly string[] | undefined,
): void {
  testOverride = value;
}
