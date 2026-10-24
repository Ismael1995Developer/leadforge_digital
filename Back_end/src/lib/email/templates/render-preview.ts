/**
 * Preview unificado — Etapa 9A + Etapa 10 (billing.charge_issued).
 * Usa renderEmailTemplate (SYSTEM = renderer; SPACE_OVERRIDE = string sanitizada).
 * Nunca chama sendEmail.
 */

import {
  EMAIL_EVENTS,
  getEventSenderProfileLabel,
  type EmailEventKey,
} from "@backend/lib/email/events";
import { getSpaceEmailEventConfig } from "@backend/lib/email/space-event-config";
import { BadRequestError } from "@backend/lib/api";
import { isTemplateOverrideSupported } from "./space-template-override";
import { renderEmailTemplate, type EmailTemplateSource } from "./resolve";
import type { TemplateVariableDef } from "./variables";
import { listTemplateVariableDefs } from "./variables";

export interface EventEmailPreview {
  eventKey: EmailEventKey;
  space: string;
  subject: string;
  html: string;
  ccEmails: string[];
  configured: boolean;
  toDescription: string;
  replyToDescription: string | null;
  senderProfile: string;
  senderProfileLabel: string;
  templateSource: EmailTemplateSource;
  templateSourceLabel: "Padrão do sistema" | "Personalizado para este Space";
  allowedVariables: readonly string[];
  variableDefs: readonly TemplateVariableDef[];
  sanitizationStripped: boolean;
  note: string;
}

/**
 * Monta preview admin do evento. Fixture fictícia; sem SMTP; sem PII real.
 * `draft` = rascunho da UI (ainda não salvo).
 */
export async function buildEventEmailPreview(input: {
  eventKey: EmailEventKey;
  tenantId: string;
  space: string;
  draft?: { subjectTemplate: string; bodyTemplate: string };
}): Promise<EventEmailPreview> {
  const meta = EMAIL_EVENTS[input.eventKey];
  if (!meta.previewSupported) {
    throw new BadRequestError(
      "Preview disponível apenas para eventos com suporte nesta etapa.",
    );
  }
  if (input.draft && !isTemplateOverrideSupported(input.eventKey)) {
    throw new BadRequestError(
      "Override de template ainda não disponível para este evento.",
    );
  }

  const [rendered, config] = await Promise.all([
    renderEmailTemplate({
      eventKey: input.eventKey,
      tenantId: input.tenantId,
      space: input.space,
      draft: isTemplateOverrideSupported(input.eventKey)
        ? input.draft
        : undefined,
    }),
    getSpaceEmailEventConfig(input.tenantId, input.space, input.eventKey),
  ]);

  return {
    eventKey: input.eventKey,
    space: input.space,
    subject: rendered.subject,
    html: rendered.body,
    ccEmails: config.ccEmails,
    configured: config.configured,
    toDescription: meta.toDescription,
    replyToDescription: meta.replyToDescription ?? null,
    senderProfile: meta.defaultSenderProfile,
    senderProfileLabel: getEventSenderProfileLabel(input.eventKey),
    templateSource: rendered.source,
    templateSourceLabel: rendered.sourceLabel,
    allowedVariables: rendered.allowedVariables,
    variableDefs: listTemplateVariableDefs(input.eventKey),
    sanitizationStripped: Boolean(rendered.sanitizationStripped),
    note: "Preview com dados fictícios — nenhum e-mail foi enviado.",
  };
}
