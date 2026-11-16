/**
 * Notificações de negócio do SaaS no painel da agência (Feature-035).
 *
 * Tipos estáveis (`Notification.type`) e severidade. A severidade não tem
 * coluna própria: vai em `metadata.severity` e o sino pinta o ponto.
 */

export const SAAS_NOTIFICATION_TYPES = [
  "saas.signup_completed",
  "saas.subscription_paid",
  "saas.pix_pending",
  "saas.pix_expired",
  "saas.payment_failed",
  "saas.refund_requested",
  "saas.subscription_cancelled",
  "saas.legispro_provisioned",
  "saas.legispro_provision_failed",
] as const;

export type SaasNotificationType = (typeof SAAS_NOTIFICATION_TYPES)[number];

export type SaasSeverity = "info" | "aviso" | "alto";

export const SAAS_SEVERITY: Record<SaasNotificationType, SaasSeverity> = {
  "saas.signup_completed": "info",
  "saas.subscription_paid": "info",
  "saas.pix_pending": "aviso",
  "saas.pix_expired": "aviso",
  "saas.payment_failed": "aviso",
  "saas.refund_requested": "alto",
  "saas.subscription_cancelled": "alto",
  "saas.legispro_provisioned": "info",
  "saas.legispro_provision_failed": "alto",
};

/** Um evento de negócio, já sem dado pessoal. */
export interface SaasBusinessEvent {
  type: SaasNotificationType;
  /** Chave estável do evento; vira `<dedupBase>:<userId>` por destinatário. */
  dedupBase: string;
  organizationId: string;
  title: string;
  message: string;
}
