/**
 * Resolução de template transacional — Etapa 9A/9B + Etapa 10 (billing).
 *
 * Override ativo/válido → SPACE_OVERRIDE (STRING_TEMPLATE).
 * Senão → SYSTEM / CODE_RENDERER (renderer TypeScript autoritativo).
 *
 * Preview/config: sempre pode resolver override (9A).
 * Envio real: `render*ForDispatch` respeita feature flag.
 */

import {
  EMAIL_EVENTS,
  isEmailEventKey,
  type EmailEventKey,
} from "@backend/lib/email/events";
import { BadRequestError } from "@backend/lib/api";
import { buildBillingChargeIssuedPreview } from "@backend/lib/email/preview-billing-charge-issued";
import { buildBillingPaymentConfirmedPreview } from "@backend/lib/email/preview-billing-payment-confirmed";
import { buildClientWelcomePreview } from "@backend/lib/email/preview-client-welcome";
import {
  buildProjectApprovedPreview,
  buildProjectReviewRequestedPreview,
  buildProjectStageCompletedPreview,
} from "@backend/lib/email/preview-project";
import { logWarn } from "@backend/lib/observability/logger";
import {
  listAllowedTemplateVariables,
  TICKET_OPENED_VARIABLES,
} from "./variables";
import {
  findActiveTemplateOverride,
  isTemplateOverrideSupported,
} from "./space-template-override";
import { renderStringTemplateForPreview } from "./render-override";
import { getSpace } from "@backend/lib/spaces/config";

export type EmailTemplateSource = "SYSTEM" | "SPACE_OVERRIDE";

export type EmailTemplateMode = "CODE_RENDERER" | "STRING_TEMPLATE";

export interface ResolveEmailTemplateInput {
  eventKey: string;
  tenantId: string;
  space: string;
  /**
   * Rascunho (preview UI) — não persiste; se válido, trata como SPACE_OVERRIDE.
   * Usado só em preview; envio real ignora.
   */
  draft?: {
    subjectTemplate: string;
    bodyTemplate: string;
  };
}

export interface ResolvedEmailTemplate {
  eventKey: EmailEventKey;
  source: EmailTemplateSource;
  mode: EmailTemplateMode;
  subjectTemplate: string | null;
  bodyTemplate: string | null;
  allowedVariables: readonly string[];
  sourceLabel: "Padrão do sistema" | "Personalizado para este Space";
}

export interface RenderedEmailTemplate {
  eventKey: EmailEventKey;
  source: EmailTemplateSource;
  sourceLabel: "Padrão do sistema" | "Personalizado para este Space";
  subject: string;
  body: string;
  allowedVariables: readonly string[];
  sanitizationStripped?: boolean;
}

function systemResolved(eventKey: EmailEventKey): ResolvedEmailTemplate {
  return {
    eventKey,
    source: "SYSTEM",
    mode: "CODE_RENDERER",
    subjectTemplate: null,
    bodyTemplate: null,
    allowedVariables: listAllowedTemplateVariables(eventKey),
    sourceLabel: "Padrão do sistema",
  };
}

async function renderSystemPreview(
  eventKey: EmailEventKey,
  space: string,
): Promise<{ subject: string; html: string }> {
  if (eventKey === "ticket.opened") {
    // Dinâmico: evita puxar opening-email/@/auth no caminho de billing.
    const { buildTicketOpenedPreview } = await import(
      "@backend/lib/email/preview-ticket-opened"
    );
    const rendered = await buildTicketOpenedPreview(space);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "billing.charge_issued") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildBillingChargeIssuedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "billing.payment_confirmed") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildBillingPaymentConfirmedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "client.welcome") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildClientWelcomePreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "project.review_requested") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildProjectReviewRequestedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "project.approved") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildProjectApprovedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "project.stage_completed") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const rendered = buildProjectStageCompletedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (eventKey === "ticket.execution_completed") {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const { buildTicketExecutionCompletedPreview } = await import(
      "@backend/lib/tickets/preview-execution-completed"
    );
    const rendered = buildTicketExecutionCompletedPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  if (
    eventKey === "project.created" ||
    eventKey === "project.planning_approval_requested" ||
    eventKey === "project.documentation_delivered"
  ) {
    let brandName: string | undefined;
    try {
      brandName = getSpace(space).name;
    } catch {
      brandName = undefined;
    }
    const {
      buildProjectCreatedPreview,
      buildProjectDocumentationPreview,
      buildProjectPlanningApprovalPreview,
    } = await import("@backend/lib/planejamentos/project-lifecycle-emails");
    const rendered =
      eventKey === "project.created"
        ? buildProjectCreatedPreview(brandName)
        : eventKey === "project.documentation_delivered"
          ? buildProjectDocumentationPreview(brandName)
          : buildProjectPlanningApprovalPreview(brandName);
    return { subject: rendered.subject, html: rendered.html };
  }
  throw new BadRequestError(
    "Renderização de template ainda não disponível para este evento.",
  );
}

/**
 * Resolve metadados do template.
 * Override inválido/inativo → fallback CODE_RENDERER.
 */
export async function resolveEmailTemplate(
  input: ResolveEmailTemplateInput,
): Promise<ResolvedEmailTemplate> {
  if (!isEmailEventKey(input.eventKey)) {
    throw new BadRequestError("Evento de e-mail desconhecido.");
  }
  const eventKey = input.eventKey;

  if (!isTemplateOverrideSupported(eventKey)) {
    // Preview CODE_RENDERER sem override (ex.: project.* PREVIEW_ONLY).
    if (EMAIL_EVENTS[eventKey].previewSupported) {
      return systemResolved(eventKey);
    }
    throw new BadRequestError(
      "Template transacional ainda não disponível para este evento.",
    );
  }

  const allowedVariables = listAllowedTemplateVariables(eventKey);

  if (input.draft?.subjectTemplate && input.draft?.bodyTemplate) {
    return {
      eventKey,
      source: "SPACE_OVERRIDE",
      mode: "STRING_TEMPLATE",
      subjectTemplate: input.draft.subjectTemplate,
      bodyTemplate: input.draft.bodyTemplate,
      allowedVariables,
      sourceLabel: "Personalizado para este Space",
    };
  }

  try {
    const override = await findActiveTemplateOverride({
      tenantId: input.tenantId,
      space: input.space,
      eventKey,
    });
    if (override) {
      return {
        eventKey,
        source: "SPACE_OVERRIDE",
        mode: "STRING_TEMPLATE",
        subjectTemplate: override.subjectTemplate,
        bodyTemplate: override.bodyTemplate,
        allowedVariables,
        sourceLabel: "Personalizado para este Space",
      };
    }
  } catch (err) {
    void logWarn({
      scope: "email.template",
      action: "resolve_override_fallback",
      message: "Falha ao resolver override — usando CODE_RENDERER.",
      error: err instanceof Error ? err : undefined,
    });
  }

  return systemResolved(eventKey);
}

/**
 * Resolve + renderiza subject/body (preview / biblioteca).
 * SYSTEM → renderer de produção.
 * SPACE_OVERRIDE → fragmento tipado + sanitize + layout institucional.
 */
export async function renderEmailTemplate(
  input: ResolveEmailTemplateInput,
): Promise<RenderedEmailTemplate> {
  const resolved = await resolveEmailTemplate(input);

  if (resolved.source === "SYSTEM") {
    const rendered = await renderSystemPreview(resolved.eventKey, input.space);
    return {
      eventKey: resolved.eventKey,
      source: resolved.source,
      sourceLabel: resolved.sourceLabel,
      subject: rendered.subject,
      body: rendered.html,
      allowedVariables: resolved.allowedVariables,
    };
  }

  if (
    resolved.source === "SPACE_OVERRIDE" &&
    resolved.subjectTemplate &&
    resolved.bodyTemplate
  ) {
    try {
      const rendered = await renderStringTemplateForPreview({
        eventKey: resolved.eventKey,
        space: input.space,
        subjectTemplate: resolved.subjectTemplate,
        bodyTemplate: resolved.bodyTemplate,
      });
      return {
        eventKey: resolved.eventKey,
        source: resolved.source,
        sourceLabel: resolved.sourceLabel,
        subject: rendered.subject,
        body: rendered.body,
        allowedVariables: resolved.allowedVariables,
        sanitizationStripped: rendered.sanitizationStripped,
      };
    } catch (err) {
      void logWarn({
        scope: "email.template",
        action: "render_override_fallback",
        message: "Override inválido no render — fallback para CODE_RENDERER.",
        error: err instanceof Error ? err : undefined,
      });
      const rendered = await renderSystemPreview(
        resolved.eventKey,
        input.space,
      );
      return {
        eventKey: resolved.eventKey,
        source: "SYSTEM",
        sourceLabel: "Padrão do sistema",
        subject: rendered.subject,
        body: rendered.html,
        allowedVariables: resolved.allowedVariables,
        sanitizationStripped: true,
      };
    }
  }

  throw new BadRequestError(
    "Renderização de template ainda não disponível para este evento.",
  );
}

export type TicketOpenedVariable = (typeof TICKET_OPENED_VARIABLES)[number];
