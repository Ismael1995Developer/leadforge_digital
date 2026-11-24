/**
 * Régua comercial das assinaturas (06-billing, "Inadimplência — PROPOSTO").
 * Valores padrão; ainda não são editáveis por versão da oferta (015.5).
 * Todos contados em dias comerciais (America/Sao_Paulo, D27), a partir do dia
 * D em que o período pago termina.
 */
export interface BillingPolicy {
  /** D+N em que começa a leitura/exportação apenas (D a D+3 ainda operam). */
  readOnlyFromDay: number;
  /** D+N em que o acesso é suspenso. */
  suspendedFromDay: number;
  /** Dias depois da suspensão em que a assinatura encerra e volta ao Free. */
  endAfterSuspensionDays: number;
  /** Quantos dias antes do fim do período a cobrança de renovação é criada. */
  renewalLeadDays: number;
  /** Prazo para pagar a primeira cobrança antes de a assinatura ser abandonada. */
  firstChargeDueDays: number;
}

/** Dias do primeiro pagamento em que o reembolso integral é direito (não pode ser negado). */
export const WITHDRAWAL_WINDOW_DAYS = 7;

export const DEFAULT_BILLING_POLICY: Readonly<BillingPolicy> = Object.freeze({
  readOnlyFromDay: 4,
  suspendedFromDay: 6,
  endAfterSuspensionDays: 30,
  renewalLeadDays: 7,
  firstChargeDueDays: 3,
});
