/**
 * Ponto de entrada do módulo de pagamentos. Exporta o gateway ativo e os
 * tipos/config/persistência. Trocar de provedor no futuro = mudar só esta
 * linha (o resto do app importa `gateway` daqui).
 */

import { mercadoPagoGateway } from "./mercadopago";
import type { PaymentGateway } from "./types";

export const gateway: PaymentGateway = mercadoPagoGateway;

export * from "./types";
export { paymentsConfigured, mpPublicKey, mpWebhookSecret } from "./config";
export { verifyMercadoPagoWebhook } from "./mercadopago";
export {
  recordPayment,
  updatePaymentByExternalId,
  getPaymentById,
} from "./repository";
