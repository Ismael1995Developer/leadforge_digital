/**
 * Feature flag — uso de SpaceEmailTemplateOverride no envio real (9B/9C).
 *
 * Default de código: **false**.
 * Parser estrito — só `"true"` (case-insensitive, trim) habilita.
 * `"1"`, `"yes"`, `"on"` e qualquer truthy genérico → **false**.
 *
 * Preview/config (9A) NÃO dependem desta flag.
 * Esta etapa NÃO altera .env.
 */

const ENV_KEY = "EMAIL_TEMPLATE_OVERRIDES_ENABLED";

/** Override só para testes (undefined = respeitar código/env). */
let testOverride: boolean | undefined;

/**
 * Interpreta valor cru da flag. Nunca ativa por truthy genérico.
 *
 * undefined / "" / "false" / "0" / inválido → false
 * "true" → true
 */
export function parseEmailTemplateOverridesFlag(
  raw: string | undefined | null,
): boolean {
  if (raw == null) return false;
  const v = String(raw).trim().toLowerCase();
  if (v === "") return false;
  if (v === "true") return true;
  // "false", "0", "1", "yes", "on", lixo → false (allowlist fechada)
  return false;
}

/**
 * true → envio real de ticket.opened / billing.charge_issued /
 * billing.payment_confirmed / client.welcome
 * pode usar SPACE_OVERRIDE.
 * false → sempre CODE_RENDERER, sem query de override.
 */
export function isEmailTemplateOverridesEnabled(): boolean {
  if (testOverride !== undefined) return testOverride;
  return parseEmailTemplateOverridesFlag(process.env[ENV_KEY]);
}

/** Nome da env (documentação / diagnóstico) — sem ler valor em logs. */
export const EMAIL_TEMPLATE_OVERRIDES_ENV_KEY = ENV_KEY;

/** Somente testes. Passar `undefined` restaura o comportamento normal. */
export function setEmailTemplateOverridesEnabledForTests(
  value: boolean | undefined,
): void {
  testOverride = value;
}
