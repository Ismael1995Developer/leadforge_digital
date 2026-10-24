/**
 * Renderização de template STRING (override) — Etapa 9A/9B + Etapa 10.
 *
 * bodyTemplate = FRAGMENTO de conteúdo.
 * Layout/header/branding = wrap* (código).
 *
 * Com dados reais → envio; sem → fixture de preview.
 */

import type { Ticket } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api";
import {
  getTicketForm,
  type TicketFormConfig,
} from "@backend/lib/tickets/form-config";
import { wrapTicketOpenedEmailFragment } from "@backend/lib/tickets/email";
import {
  wrapBillingChargeIssuedEmailFragment,
  type ChargeEmailParams,
} from "@backend/lib/cobranca/emails";
import {
  wrapPaymentConfirmedEmailFragment,
  type PaymentConfirmedEmailParams,
} from "@backend/lib/cobranca/payment-confirmed-renderer";
import {
  wrapClientWelcomeEmailFragment,
  type WelcomeEmailParams,
} from "@backend/lib/clientes/welcome-email";
import {
  previewTicketOpenedFixture,
  type TicketOpenedPreview,
} from "@backend/lib/email/preview-ticket-opened";
import {
  buildBillingChargeIssuedVariableValues,
  previewBillingChargeIssuedFixture,
} from "@backend/lib/email/preview-billing-charge-issued";
import {
  buildBillingPaymentConfirmedVariableValues,
  previewPaymentConfirmedFixture,
} from "@backend/lib/email/preview-billing-payment-confirmed";
import {
  buildClientWelcomeVariableValues,
  previewClientWelcomeFixture,
} from "@backend/lib/email/preview-client-welcome";
import type { EmailEventKey } from "@backend/lib/email/events";
import { getSpace } from "@backend/lib/spaces/config";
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
    const { brandedConfig } = await import(
      "@backend/lib/tickets/opening-email"
    );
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

/**
 * Override STRING_TEMPLATE de `billing.charge_issued`.
 * Com `charge` → envio real; sem → fixture de preview.
 */
export function renderBillingChargeIssuedStringTemplate(input: {
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
  charge?: ChargeEmailParams;
}): RenderedStringTemplate {
  assertEmailBodyIsFragment(input.bodyTemplate);

  let charge = input.charge;
  if (!charge) {
    charge = previewBillingChargeIssuedFixture();
    try {
      charge = { ...charge, brandName: getSpace(input.space).name };
    } catch {
      // Mantém brandName da fixture.
    }
  }

  const values = buildBillingChargeIssuedVariableValues(charge);

  let subject: string;
  let fragment: string;
  try {
    subject = interpolateSubjectTemplate(
      input.subjectTemplate,
      "billing.charge_issued",
      values,
    );
    fragment = interpolateBodyTemplate(
      input.bodyTemplate,
      "billing.charge_issued",
      values,
    );
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new BadRequestError(
      err instanceof Error ? err.message : "Falha ao interpolar template.",
    );
  }

  const final = sanitizeTransactionalEmailHtml(fragment);
  const body = wrapBillingChargeIssuedEmailFragment(charge, final.html);

  return {
    subject,
    body,
    sanitizationStripped: final.stripped,
  };
}

/**
 * Override STRING_TEMPLATE de `billing.payment_confirmed`.
 * Com `receipt` → envio real; sem → fixture de preview.
 */
export function renderPaymentConfirmedStringTemplate(input: {
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
  receipt?: PaymentConfirmedEmailParams;
}): RenderedStringTemplate {
  assertEmailBodyIsFragment(input.bodyTemplate);

  let receipt = input.receipt;
  if (!receipt) {
    receipt = previewPaymentConfirmedFixture();
    try {
      receipt = { ...receipt, brandName: getSpace(input.space).name };
    } catch {
      // Mantém brandName da fixture.
    }
  }

  const values = buildBillingPaymentConfirmedVariableValues(receipt);

  let subject: string;
  let fragment: string;
  try {
    subject = interpolateSubjectTemplate(
      input.subjectTemplate,
      "billing.payment_confirmed",
      values,
    );
    fragment = interpolateBodyTemplate(
      input.bodyTemplate,
      "billing.payment_confirmed",
      values,
    );
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new BadRequestError(
      err instanceof Error ? err.message : "Falha ao interpolar template.",
    );
  }

  const final = sanitizeTransactionalEmailHtml(fragment);
  const body = wrapPaymentConfirmedEmailFragment(receipt, final.html);

  return {
    subject,
    body,
    sanitizationStripped: final.stripped,
  };
}

/**
 * Override STRING_TEMPLATE de `client.welcome`.
 * Com `welcome` → envio real; sem → fixture de preview.
 */
export function renderClientWelcomeStringTemplate(input: {
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
  welcome?: WelcomeEmailParams;
}): RenderedStringTemplate {
  assertEmailBodyIsFragment(input.bodyTemplate);

  let welcome = input.welcome;
  if (!welcome) {
    welcome = previewClientWelcomeFixture();
    try {
      welcome = { ...welcome, brandName: getSpace(input.space).name };
    } catch {
      // Mantém brandName da fixture.
    }
  }

  const values = buildClientWelcomeVariableValues(welcome);

  let subject: string;
  let fragment: string;
  try {
    subject = interpolateSubjectTemplate(
      input.subjectTemplate,
      "client.welcome",
      values,
    );
    fragment = interpolateBodyTemplate(
      input.bodyTemplate,
      "client.welcome",
      values,
    );
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new BadRequestError(
      err instanceof Error ? err.message : "Falha ao interpolar template.",
    );
  }

  const final = sanitizeTransactionalEmailHtml(fragment);
  const body = wrapClientWelcomeEmailFragment(welcome, final.html);

  return {
    subject,
    body,
    sanitizationStripped: final.stripped,
  };
}

/** Helpers tipados por eventKey — ticket + billing + client.welcome. */
export async function renderStringTemplateForPreview(input: {
  eventKey: EmailEventKey;
  space: string;
  subjectTemplate: string;
  bodyTemplate: string;
}): Promise<RenderedStringTemplate> {
  if (input.eventKey === "ticket.opened") {
    return renderTicketOpenedStringTemplate(input);
  }
  if (input.eventKey === "billing.charge_issued") {
    return renderBillingChargeIssuedStringTemplate(input);
  }
  if (input.eventKey === "billing.payment_confirmed") {
    return renderPaymentConfirmedStringTemplate(input);
  }
  if (input.eventKey === "client.welcome") {
    return renderClientWelcomeStringTemplate(input);
  }
  throw new BadRequestError(
    "Renderização de override ainda não disponível para este evento.",
  );
}

/** Export para testes — fixture + valores. */
export async function ticketOpenedPreviewValues(
  space: string,
): Promise<{ preview: TicketOpenedPreview; values: Record<string, string> }> {
  const form = getTicketForm(space)!;
  const { brandedConfig } = await import("@backend/lib/tickets/opening-email");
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
