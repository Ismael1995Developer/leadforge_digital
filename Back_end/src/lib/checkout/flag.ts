/**
 * Trava de implantação do checkout self-service (PR 4E).
 *
 * Default de código: **false**. Desligada, a compra direta (`ctaType =
 * MERCADO_PAGO`) segue exatamente o fluxo legado (`sitepkgcheckout:`, sem
 * Deal nem Invoice). Ligada, ela entra em Aquisição Digital e paga por
 * Invoice, no mesmo motor do ciclo de vida. Ninguém liga isto pelo código:
 * é decisão do operador, ambiente por ambiente.
 *
 * Parser estrito, igual ao de `CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED`: só
 * `"true"` (sem diferenciar maiúsculas, com trim) habilita.
 */

const ENV_KEY = "SELF_SERVICE_CHECKOUT_ENABLED";

/** Override só para testes (undefined = respeitar o ambiente). */
let testOverride: boolean | undefined;

export function parseSelfServiceCheckoutFlag(
  raw: string | undefined | null,
): boolean {
  if (raw == null) return false;
  return String(raw).trim().toLowerCase() === "true";
}

export function selfServiceCheckoutEnabled(): boolean {
  if (testOverride !== undefined) return testOverride;
  return parseSelfServiceCheckoutFlag(process.env[ENV_KEY]);
}

/** Só para testes: `undefined` devolve o controle ao ambiente. */
export function setSelfServiceCheckoutEnabledForTest(
  value: boolean | undefined,
): void {
  testOverride = value;
}
