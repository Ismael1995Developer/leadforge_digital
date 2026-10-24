/**
 * Sistema de E-mail — barrel leve.
 *
 * Só reexporta o que é seguro carregar sem puxar Prisma/Tickets/`@/auth`
 * (o teste `sender.reset-modules` e outros fluxos importam daqui).
 *
 * Central de E-mails (CC, dispatch, templates): importe pelos caminhos
 * específicos (`@backend/lib/email/resolve-dispatch`, `…/templates/…`, etc.).
 * Ver `docs/central-de-emails.md`.
 */

export { getEmailConfig, validateEmailConfig } from "./config";
export {
  sendEmail,
  ensureEmailTransportReady,
  emailTemplates,
  resolveFromHeader,
  type EmailOptions,
  type EmailResult,
} from "./sender";
export {
  EMAIL_EVENT_KEYS,
  EMAIL_EVENTS,
  isEmailEventKey,
  parseEmailEventKey,
  isConfigurableEmailEvent,
  isCcDispatchSupported,
  getEventSenderProfileLabel,
  listEmailEventsByGroup,
  type EmailEventKey,
  type EmailEventStatus,
  type EmailCcClass,
  type EmailEventModule,
  type EmailEventMeta,
} from "./events";
export {
  EMAIL_SENDER_PROFILES,
  EMAIL_SENDER_PROFILE_LABELS,
  EMAIL_SENDER_PROFILE_DISPLAY_NAMES,
  isEmailSenderProfile,
  parseEmailSenderProfile,
  resolveSenderAliasAddress,
  formatSenderFromHeader,
  sanitizeFromDisplayName,
  listSenderProfileLabels,
  type EmailSenderProfile,
  type ResolvedSenderAlias,
} from "./sender-profile";
export {
  normalizeCcEmails,
  normalizeCcEmail,
  subtractToFromCc,
  MAX_SPACE_EMAIL_CC,
} from "./cc";
export {
  isEmailTemplateOverridesEnabled,
  parseEmailTemplateOverridesFlag,
  EMAIL_TEMPLATE_OVERRIDES_ENV_KEY,
} from "./template-overrides-flag";
export {
  TEMPLATE_FALLBACK_REASONS,
  classifyTemplateFallbackError,
  type TemplateFallbackReason,
} from "./templates/fallback-reasons";
