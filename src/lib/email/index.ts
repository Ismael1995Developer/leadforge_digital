/**
 * Sistema de E-mail
 *
 * Exportações principais para uso em toda a aplicação
 */

export { getEmailConfig, validateEmailConfig } from "./config";
export {
  sendEmail,
  ensureEmailTransportReady,
  emailTemplates,
  type EmailOptions,
  type EmailResult,
} from "./sender";
