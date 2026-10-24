/**
 * Configuração do módulo de pagamentos. Lê as credenciais do ambiente.
 * - MERCADOPAGO_ACCESS_TOKEN: SECRETO, server-only (nunca vai ao navegador).
 * - NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY: público (usado pelo Payment Brick).
 * - MERCADOPAGO_WEBHOOK_SECRET: valida a assinatura do webhook. Opcional em
 *   dev/preview (ver `verifyMercadoPagoWebhook`, fail-open sem ele) — mas
 *   OBRIGATÓRIO em produção quando o gateway estiver configurado: sem ele,
 *   `POST /api/pagamentos/webhook` recusa a notificação (503, fail-closed)
 *   em vez de aceitar qualquer payload não-assinado como confirmação
 *   financeira.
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
 * da Orders API) — fixo, é a marca do LeadForge. Ajuda a evitar estornos (o
 * cliente reconhece a compra) e é requisito da "Qualidade da integração".
 *
 * "LEADFORGEDIGITAL" (16 chars) é aceito pela API sem erro (confirmado em
 * sandbox — a validação da Orders API não rejeita), MAS o verificador de
 * "Qualidade da integração" continuou marcando esse item como pendente
 * mesmo com o valor deployado e confirmado no bundle de produção — ou seja,
 * a API aceita, mas a análise de QUALIDADE (separada da validação) segue a
 * recomendação de exibição do próprio SDK ("≈10 chars max") e não pontua
 * acima disso. Encurtado pra "LEADFORGE" (9 chars) pra ficar dentro do
 * limite recomendado. A Ultratech usa uma conta MP separada e vai ter seu
 * próprio descriptor quando o checkout de lá for ajustado.
 */
export function mpStatementDescriptor(): string {
  return "LEADFORGE";
}

/** O gateway está configurado o suficiente pra criar pagamentos? */
export function paymentsConfigured(): boolean {
  return Boolean(mpAccessToken());
}
