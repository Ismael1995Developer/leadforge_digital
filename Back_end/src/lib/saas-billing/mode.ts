/**
 * Modo de cobrança SaaS. Desligado por padrão e fail-closed: só o texto exato
 * `simulated` liga, e nunca em produção. Não existe valor `live` neste ciclo;
 * qualquer outro texto (inclusive `live`) conta como desligado.
 */
export type SaasBillingMode = "off" | "simulated";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Único ponto que decide o modo efetivo, também quando um chamador passa
 * `simulated` direto por parâmetro: em produção o resultado é sempre `off`.
 * Todo caminho de cobrança (pagamento, webhook, conciliação, job, provedor)
 * passa por aqui.
 */
export function effectiveSaasBillingMode(
  requested: SaasBillingMode | undefined,
  env: Env = process.env,
): SaasBillingMode {
  if (env.NODE_ENV === "production") return "off";
  const raw = (requested ?? env.SAAS_BILLING_MODE)?.trim().toLowerCase();
  return raw === "simulated" ? "simulated" : "off";
}

export function resolveSaasBillingMode(
  env: Env = process.env,
): SaasBillingMode {
  return effectiveSaasBillingMode(undefined, env);
}
