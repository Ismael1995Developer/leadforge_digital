/**
 * Modo de cobrança SaaS. Desligado por padrão e fail-closed. Só os textos
 * exatos abaixo ligam:
 * - `simulated`: provedor falso, só fora de produção;
 * - `sandbox`: Mercado Pago com credencial de USUÁRIO DE TESTE (Feature-022.4),
 *   só fora de produção;
 * - `live` (Feature-033.A1): Mercado Pago com credencial REAL, dinheiro de
 *   verdade. Liga só por `SAAS_BILLING_MODE=live` E só com as duas credenciais
 *   `SAAS_MERCADOPAGO_*` presentes; sem elas, fica `off` (nunca cai noutro modo).
 * Qualquer outro texto conta como desligado. Em produção, `simulated` e
 * `sandbox` ficam sempre `off`: só `live` vale.
 */
export type SaasBillingMode = "off" | "simulated" | "sandbox" | "live";

type Env = Readonly<Record<string, string | undefined>>;

/** `live` precisa do token de acesso e do segredo do webhook de produção. */
export function liveCredentialsPresent(env: Env): boolean {
  return Boolean(
    env.SAAS_MERCADOPAGO_ACCESS_TOKEN?.trim() &&
      env.SAAS_MERCADOPAGO_WEBHOOK_SECRET?.trim(),
  );
}

/**
 * Único ponto que decide o modo efetivo, também quando um chamador passa o modo
 * direto por parâmetro. Todo caminho de cobrança (pagamento, webhook,
 * conciliação, job, provedor) passa por aqui.
 */
export function effectiveSaasBillingMode(
  requested: SaasBillingMode | undefined,
  env: Env = process.env,
): SaasBillingMode {
  const raw = (requested ?? env.SAAS_BILLING_MODE)?.trim().toLowerCase();
  if (raw === "live") return liveCredentialsPresent(env) ? "live" : "off";
  if (env.NODE_ENV === "production") return "off";
  if (raw === "simulated" || raw === "sandbox") return raw;
  return "off";
}

export function resolveSaasBillingMode(
  env: Env = process.env,
): SaasBillingMode {
  return effectiveSaasBillingMode(undefined, env);
}

/** Modos que falam com o Mercado Pago (webhook público e adaptador real). */
export function isMercadoPagoMode(mode: SaasBillingMode): boolean {
  return mode === "sandbox" || mode === "live";
}
