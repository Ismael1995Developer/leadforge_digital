/**
 * Exportações centralizadas de tracking
 */

// Configurações
export * from "./config";

// Funções de analytics
export * from "../analytics";

// Os componentes React (GoogleAnalytics, MetaPixel, UmamiAnalytics,
// MetaVerification) moraram aqui e agora vivem em
// `WebSite/src/components/tracking/` — importados de lá, nunca por este barrel.

// Tracking client-safe (o módulo server-only de envio à Meta CAPI fica em
// ./metaCapi — importado direto pelas rotas, nunca por este barrel).
export { trackFbqEvent, trackMetaContact } from "./fbq";
export {
  trackGaEvent,
  trackGaLead,
  trackGaWhatsappClick,
  instalarRastreioWhatsapp,
} from "./ga";

// Atribuição de campanha (fbc/fbp/UTMs) para persistir no CRM e anexar ao
// link de checkout.
export {
  captureAttribution,
  getMetaAttribution,
  buildCheckoutUrl,
} from "./attribution";
export type { MetaAttribution } from "./attribution";
