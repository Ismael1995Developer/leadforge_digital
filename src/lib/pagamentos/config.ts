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

/**
 * Texto que aparece na fatura do cartão do pagador (`config.statement_descriptor`
 * da Orders API). O MP recomenda ≈13 caracteres, sem acento/pontuação. Ajuda a
 * evitar estornos (o cliente reconhece a compra) e é requisito da "Qualidade da
 * integração". Configurável por `MERCADOPAGO_STATEMENT_DESCRIPTOR`; cai pra marca.
 *
 * O `normalize("NFD")` separa a letra do acento e o filtro `[^A-Za-z0-9 ]`
 * remove tanto o acento (marca combinante) quanto qualquer pontuação.
 */
export function mpStatementDescriptor(): string {
  const raw = process.env.MERCADOPAGO_STATEMENT_DESCRIPTOR || "LEADFORGE";
  return raw
    .normalize("NFD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .slice(0, 13)
    .toUpperCase();
}

/** O gateway está configurado o suficiente pra criar pagamentos? */
export function paymentsConfigured(): boolean {
  return Boolean(mpAccessToken());
}
