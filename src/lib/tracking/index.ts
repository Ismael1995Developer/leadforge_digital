/**
 * Exportações centralizadas de tracking
 */

// Configurações
export * from "./config";

// Funções de analytics
export * from "../analytics";

// Componentes
export { GoogleAnalytics } from "./GoogleAnalytics";
export { MetaPixel } from "./MetaPixel";
export { MetaVerification } from "./MetaVerification";

// Tracking client-safe (o módulo server-only de envio à Meta CAPI fica em
// ./metaCapi — importado direto pelas rotas, nunca por este barrel).
export { trackFbqEvent, trackMetaContact } from "./fbq";

// Atribuição de campanha (fbc/fbp/UTMs) para anexar ao link de checkout.
export { captureAttribution, buildCheckoutUrl } from "./attribution";
