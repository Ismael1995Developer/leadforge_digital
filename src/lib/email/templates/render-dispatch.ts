/**
 * Renderização para ENVIO REAL — ticket.opened (9B/9C) + billing.charge_issued (10).
 *
 * Feature flag desligada → CODE_RENDERER, sem consulta a SpaceEmailTemplateOverride.
 * Feature ligada + override válido → STRING_TEMPLATE + wrap institucional.
 * Qualquer falha de template → fallback CODE_RENDERER (uma vez) e segue ao SMTP.
 *
 * NÃO decide TO/CC/From/Reply-To. NÃO chama sendEmail.
 */

import type { Ticket } from "@prisma/client";
import type { TicketFormConfig } from "@/lib/tickets/form-config";
import { renderTeamEmail, teamSubject } from "@/lib/tickets/email";
import { chargeEmail, type ChargeEmailParams } from "@/lib/cobranca/emails";
import { logWarn } from "@/lib/observability/logger";
import { isEmailTemplateOverridesEnabled } from "@/lib/email/template-overrides-flag";
import type { EmailTemplateMode, EmailTemplateSource } from "./resolve";
import {
  renderBillingChargeIssuedStringTemplate,
  renderTicketOpenedStringTemplate,
} from "./render-override";
import { lookupSpaceEmailTemplateOverride } from "./space-template-override";
import {
  classifyTemplateFallbackError,
  isQuietTemplateFallback,
  type TemplateFallbackReason,
} from "./fallback-reasons";

export interface TicketOpenedDispatchRender {
  source: EmailTemplateSource;
  templateSource: EmailTemplateSource;
  mode: EmailTemplateMode;
  subject: string;
  html: string;
  fallbackReason?: TemplateFallbackReason;
}

export type BillingChargeIssuedDispatchRender = TicketOpenedDispatchRender;

function codeRenderer(
  ticket: Ticket,
  cfg: TicketFormConfig,
  panelUrl: string | null,
  fallbackReason?: TemplateFallbackReason,
): TicketOpenedDispatchRender {
  return {
    source: "SYSTEM",
    templateSource: "SYSTEM",
    mode: "CODE_RENDERER",
    subject: teamSubject(ticket, cfg),
    html: renderTeamEmail(ticket, cfg, panelUrl),
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

function billingCodeRenderer(
  charge: ChargeEmailParams,
  fallbackReason?: TemplateFallbackReason,
): BillingChargeIssuedDispatchRender {
  const rendered = chargeEmail(charge);
  return {
    source: "SYSTEM",
    templateSource: "SYSTEM",
    mode: "CODE_RENDERER",
    subject: rendered.subject,
    html: rendered.html,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

function warnFallback(input: {
  tenantId: string;
  space: string;
  eventKey: "ticket.opened" | "billing.charge_issued";
  reason: TemplateFallbackReason;
  err?: unknown;
}): void {
  if (isQuietTemplateFallback(input.reason)) return;
  void logWarn({
    scope: "email.template",
    action: "dispatch_override_fallback",
    message: `Falha no override de ${input.eventKey} — usando CODE_RENDERER.`,
    tenantId: input.tenantId,
    space: input.space,
    error: input.err instanceof Error ? input.err : undefined,
    metadata: {
      eventKey: input.eventKey,
      templateSource: "SYSTEM",
      templateMode: "CODE_RENDERER",
      fallbackReason: input.reason,
      errorName: input.err instanceof Error ? input.err.name : undefined,
    },
  });
}

export async function renderTicketOpenedForDispatch(input: {
  tenantId: string;
  space: string;
  ticket: Ticket;
  cfg: TicketFormConfig;
  panelUrl: string | null;
}): Promise<TicketOpenedDispatchRender> {
  const fallback = (reason?: TemplateFallbackReason) =>
    codeRenderer(input.ticket, input.cfg, input.panelUrl, reason);

  if (!isEmailTemplateOverridesEnabled()) {
    return fallback();
  }

  let lookup;
  try {
    lookup = await lookupSpaceEmailTemplateOverride({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "ticket.opened",
    });
  } catch (err) {
    const reason: TemplateFallbackReason = "RESOLUTION_ERROR";
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "ticket.opened",
      reason,
      err,
    });
    return fallback(reason);
  }

  if (lookup.status === "NOT_FOUND") {
    return fallback("OVERRIDE_NOT_FOUND");
  }
  if (lookup.status === "INACTIVE") {
    return fallback("OVERRIDE_INACTIVE");
  }
  if (lookup.status === "EMPTY") {
    const reason: TemplateFallbackReason = "INVALID_TEMPLATE";
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "ticket.opened",
      reason,
    });
    return fallback(reason);
  }

  try {
    const rendered = await renderTicketOpenedStringTemplate({
      space: input.space,
      subjectTemplate: lookup.subjectTemplate,
      bodyTemplate: lookup.bodyTemplate,
      ticket: input.ticket,
      cfg: input.cfg,
      panelUrl: input.panelUrl ?? "",
    });

    return {
      source: "SPACE_OVERRIDE",
      templateSource: "SPACE_OVERRIDE",
      mode: "STRING_TEMPLATE",
      subject: rendered.subject,
      html: rendered.body,
    };
  } catch (err) {
    const reason = classifyTemplateFallbackError(err);
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "ticket.opened",
      reason,
      err,
    });
    return fallback(reason);
  }
}

/** Resolve subject/html para billing.charge_issued. Não chama sendEmail. */
export async function renderBillingChargeIssuedForDispatch(input: {
  tenantId: string;
  space: string;
  charge: ChargeEmailParams;
}): Promise<BillingChargeIssuedDispatchRender> {
  const fallback = (reason?: TemplateFallbackReason) =>
    billingCodeRenderer(input.charge, reason);

  if (!isEmailTemplateOverridesEnabled()) {
    return fallback();
  }

  let lookup;
  try {
    lookup = await lookupSpaceEmailTemplateOverride({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "billing.charge_issued",
    });
  } catch (err) {
    const reason: TemplateFallbackReason = "RESOLUTION_ERROR";
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "billing.charge_issued",
      reason,
      err,
    });
    return fallback(reason);
  }

  if (lookup.status === "NOT_FOUND") {
    return fallback("OVERRIDE_NOT_FOUND");
  }
  if (lookup.status === "INACTIVE") {
    return fallback("OVERRIDE_INACTIVE");
  }
  if (lookup.status === "EMPTY") {
    const reason: TemplateFallbackReason = "INVALID_TEMPLATE";
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "billing.charge_issued",
      reason,
    });
    return fallback(reason);
  }

  try {
    const rendered = renderBillingChargeIssuedStringTemplate({
      space: input.space,
      subjectTemplate: lookup.subjectTemplate,
      bodyTemplate: lookup.bodyTemplate,
      charge: input.charge,
    });

    return {
      source: "SPACE_OVERRIDE",
      templateSource: "SPACE_OVERRIDE",
      mode: "STRING_TEMPLATE",
      subject: rendered.subject,
      html: rendered.body,
    };
  } catch (err) {
    const reason = classifyTemplateFallbackError(err);
    warnFallback({
      tenantId: input.tenantId,
      space: input.space,
      eventKey: "billing.charge_issued",
      reason,
      err,
    });
    return fallback(reason);
  }
}
