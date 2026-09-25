/**
 * Renderização de template STRING (override) — Etapa 9A/9B.
 *
 * bodyTemplate = FRAGMENTO de conteúdo.
 * Layout/header/branding = wrapTicketOpenedEmailFragment (código).
 *
 * Com ticket/cfg/panelUrl → envio real (9B).
 * Sem → fixture de preview (9A).
 */

import type { Ticket } from "@prisma/client";
import { BadRequestError } from "@/lib/api";
import {
  getTicketForm,
  type TicketFormConfig,
} from "@/lib/tickets/form-config";
import { wrapTicketOpenedEmailFragment } from "@/lib/tickets/email";
import {
  previewTicketOpenedFixture,
  type TicketOpenedPreview,
} from "@/lib/email/preview-ticket-opened";
import type { EmailEventKey } from "@/lib/email/events";
import {
  interpolateBodyTemplate,
  interpolateSubjectTemplate,
} from "./variables";
import {
  assertEmailBodyIsFragment,
  sanitizeTransactionalEmailHtml,
} from "./sanitize";

export function buildTicketOpenedVariableValues(
  ticket: Ticket,
  brandName: string,
  panelUrl: string,
): Record<string, string> {
  return {
    "ticket.number": String(ticket.number),
    "ticket.code": ticket.code ?? "",
    "ticket.protocol": ticket.protocol ?? ticket.code ?? "",
    "ticket.subject": ticket.subject ?? "",
    "ticket.description": ticket.description ?? "",
    "ticket.requesterName": ticket.requesterName ?? "",
    "ticket.requesterEmail": ticket.requesterEmail ?? "",
    "ticket.priority": ticket.priority ?? "",
    "brand.name": brandName,
    panelUrl,
  };
}

export interface RenderedStringTemplate {
  subject: string;
  body: string;
  sanitizationStripped: boolean;
}

/**
 * Renderiza subject + e-mail completo (layout base + fragmento override).
 */
export async function renderTicketOpenedStringTemplate(input: {
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
  /** Envio real — quando omitidos, usa fixture de preview. */
  ticket?: Ticket;
  cfg?: TicketFormConfig;
  panelUrl?: string;
}): Promise<RenderedStringTemplate> {
  assertEmailBodyIsFragment(input.bodyTemplate);

  let cfg = input.cfg;
  let ticket = input.ticket;
  let panelUrl = input.panelUrl;

  if (!cfg || !ticket || panelUrl === undefined) {
    const form = getTicketForm(input.space);
    if (!form || !form.enabled) {
      throw new BadRequestError(
        "Este espaço não usa o módulo de Chamados — sem template de abertura.",
      );
    }
    // Import dinâmico evita ciclo opening-email ↔ templates no envio real.
    const { brandedConfig } = await import("@/lib/tickets/opening-email");
    cfg = await brandedConfig(input.space, form, null);
    ticket = previewTicketOpenedFixture(input.space);
    panelUrl =
      "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";
  }

  const values = buildTicketOpenedVariableValues(
    ticket,
    cfg.brand.name,
    panelUrl,
  );

  let subject: string;
  let fragment: string;
  try {
    subject = interpolateSubjectTemplate(
      input.subjectTemplate,
      "ticket.opened",
      values,
    );
    fragment = interpolateBodyTemplate(
      input.bodyTemplate,
      "ticket.opened",
      values,
    );
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new BadRequestError(
      err instanceof Error ? err.message : "Falha ao interpolar template.",
    );
  }

  const final = sanitizeTransactionalEmailHtml(fragment);
  const body = wrapTicketOpenedEmailFragment(cfg, final.html);

  return {
    subject,
    body,
    sanitizationStripped: final.stripped,
  };
}

/** Helpers tipados por eventKey — somente ticket.opened nesta etapa. */
export async function renderStringTemplateForPreview(input: {
  eventKey: EmailEventKey;
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
}): Promise<RenderedStringTemplate> {
  if (input.eventKey !== "ticket.opened") {
    throw new BadRequestError(
      "Renderização de override ainda não disponível para este evento.",
    );
  }
  return renderTicketOpenedStringTemplate(input);
}

/** Export para testes — fixture + valores. */
export async function ticketOpenedPreviewValues(
  space: string,
): Promise<{ preview: TicketOpenedPreview; values: Record<string, string> }> {
  const form = getTicketForm(space)!;
  const { brandedConfig } = await import("@/lib/tickets/opening-email");
  const cfg = await brandedConfig(space, form, null);
  const ticket = previewTicketOpenedFixture(space);
  const panelUrl =
    "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";
  return {
    preview: {
      eventKey: "ticket.opened",
      subject: "",
      html: "",
      panelUrl,
    },
    values: buildTicketOpenedVariableValues(ticket, cfg.brand.name, panelUrl),
  };
}
