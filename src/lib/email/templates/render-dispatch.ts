/**
 * Renderização de ticket.opened para ENVIO REAL — Etapa 9B/9C.
 *
 * Feature flag desligada → CODE_RENDERER (teamSubject/renderTeamEmail),
 * sem consulta a SpaceEmailTemplateOverride.
 *
 * Feature ligada + override válido → STRING_TEMPLATE + wrap institucional.
 * Qualquer falha de template → fallback CODE_RENDERER (uma vez) e segue ao SMTP.
 *
 * NÃO decide TO/CC/From/Reply-To. NÃO chama sendEmail.
 *
 * -----------------------------------------------------------------------
 * Política de retry após alteração de override (Etapa 9C):
 *
 * Cada tentativa de envio (CREATE ou RESEND) resolve o template **de novo**
 * no momento da tentativa. Não há snapshot de HTML/subject na
 * TicketEmailDelivery. Se o admin alterar, desativar ou restaurar o override
 * entre tentativas, a próxima usa o estado atual (CODE_RENDERER ou novo
 * SPACE_OVERRIDE). Idempotência, retry e throttling permanecem os da Delivery.
 * -----------------------------------------------------------------------
 */

import type { Ticket } from "@prisma/client";
import type { TicketFormConfig } from "@/lib/tickets/form-config";
import { renderTeamEmail, teamSubject } from "@/lib/tickets/email";
import { logWarn } from "@/lib/observability/logger";
import { isEmailTemplateOverridesEnabled } from "@/lib/email/template-overrides-flag";
import type { EmailTemplateMode, EmailTemplateSource } from "./resolve";
import { renderTicketOpenedStringTemplate } from "./render-override";
import { lookupSpaceEmailTemplateOverride } from "./space-template-override";
import {
  classifyTemplateFallbackError,
  isQuietTemplateFallback,
  type TemplateFallbackReason,
} from "./fallback-reasons";

export interface TicketOpenedDispatchRender {
  /** Alias estável — mesmo valor de `source`. */
  source: EmailTemplateSource;
  templateSource: EmailTemplateSource;
  mode: EmailTemplateMode;
  subject: string;
  html: string;
  /** Presente só quando houve tentativa de override que não vingou. */
  fallbackReason?: TemplateFallbackReason;
}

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

function warnFallback(input: {
  tenantId: string;
  space: string;
  reason: TemplateFallbackReason;
  err?: unknown;
}): void {
  if (isQuietTemplateFallback(input.reason)) return;
  void logWarn({
    scope: "email.template",
    action: "dispatch_override_fallback",
    message: "Falha no override de ticket.opened — usando CODE_RENDERER.",
    tenantId: input.tenantId,
    space: input.space,
    error: input.err instanceof Error ? input.err : undefined,
    metadata: {
      eventKey: "ticket.opened",
      templateSource: "SYSTEM",
      templateMode: "CODE_RENDERER",
      fallbackReason: input.reason,
      errorName: input.err instanceof Error ? input.err.name : undefined,
    },
  });
}

/**
 * Resolve subject/html para o aviso de abertura da OS.
 * Sempre retorna um template utilizável (fallback absoluto para CODE_RENDERER).
 */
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
    // Flag off: sem query, sem metadata de fallback, sem log.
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
      reason,
      err,
    });
    return fallback(reason);
  }
}
