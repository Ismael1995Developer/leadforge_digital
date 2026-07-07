/**
 * Configuração do módulo de pagamentos. Lê as credenciais do ambiente.
 * - MERCADOPAGO_ACCESS_TOKEN: SECRETO, server-only (nunca vai ao navegador).
 * - NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY: público (usado pelo Payment Brick).
 * - MERCADOPAGO_WEBHOOK_SECRET: opcional; valida a assinatura do webhook.
 *
 * Sem o access token, o gateway fica DESLIGADO (as rotas respondem erro claro
 * em vez de quebrar o resto do app).
 */

export function mpAccessToken(): string {
  return process.env.MERCADOPAGO_ACCESS_TOKEN ?? "";
}

export function mpPublicKey(): string {
  return process.env.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY ?? "";
}

export function mpWebhookSecret(): string {
  return process.env.MERCADOPAGO_WEBHOOK_SECRET ?? "";
}

/** O gateway está configurado o suficiente pra criar pagamentos? */
export function paymentsConfigured(): boolean {
  return Boolean(mpAccessToken());
}
