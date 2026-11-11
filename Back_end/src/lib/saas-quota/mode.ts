/**
 * Modo de aplicação do motor de direitos — Feature-017.3.
 *
 * - `shadow` (padrão): calcula a decisão, registra o que SERIA negado e deixa a
 *   operação seguir. É o modo deste ciclo (D36/B4): `enforce` só liga depois da
 *   aprovação de segurança e regressão, e da sombra sem falso positivo.
 * - `enforce`: a decisão bloqueia (409 `PLAN_LIMIT`/`PLAN_READ_ONLY`, 403).
 * - `off`: nem calcula. Desliga o motor sem tirar o opt-in das rotas.
 *
 * Valor ausente ou desconhecido vira `shadow`: um erro de digitação nunca liga
 * o bloqueio nem desliga a observação.
 */

export type EntitlementsMode = "off" | "shadow" | "enforce";

export function entitlementsMode(
  env: Record<string, string | undefined> = process.env,
): EntitlementsMode {
  const value = env.SAAS_ENTITLEMENTS_MODE?.trim().toLowerCase();
  return value === "off" || value === "enforce" ? value : "shadow";
}
