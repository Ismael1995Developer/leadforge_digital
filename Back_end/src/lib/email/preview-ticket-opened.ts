/**
 * Preview seguro de `ticket.opened` — mesmos `teamSubject` / `renderTeamEmail`
 * do envio real, com fixture fictícia (sem Ticket do banco, sem SMTP).
 */

import type { Ticket } from "@prisma/client";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { renderTeamEmail, teamSubject } from "@backend/lib/tickets/email";
import { brandedConfig } from "@backend/lib/tickets/opening-email";
import { BadRequestError } from "@backend/lib/api";

/** Dados fictícios — nunca PII real. */
export function previewTicketOpenedFixture(space: string): Ticket {
  const now = new Date("2026-09-24T15:00:00.000Z");
  return {
    id: "preview-ticket-opened",
    tenantId: "preview",
    space,
    number: 1234,
    code: "MF-1234",
    protocol: "OS-PREVIEW-1234",
    type: "suporte",
    category: "site_b2b",
    subject: "Assunto de exemplo para preview",
    description:
      "Descrição fictícia usada apenas para visualizar o layout do e-mail. Nenhum dado real de cliente ou OS é carregado.",
    requesterName: "Cliente Exemplo",
    requesterEmail: "cliente.exemplo@preview.invalid",
    requesterPhone: null,
    priority: "HIGH",
    priorityRequested: "HIGH",
    desiredDate: null,
    cep: null,
    address: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    consent: true,
    consentAt: now,
    status: "OPEN",
    internalNotes: null,
    source: "public",
    taskId: null,
    createdById: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  } as Ticket;
}

export interface TicketOpenedPreview {
  eventKey: "ticket.opened";
  subject: string;
  html: string;
  /** Link fictício no CTA — sem token e sem id real de OS. */
  panelUrl: string;
}

/**
 * Monta assunto + HTML com o renderer de produção. `projectPlanId` fica nulo
 * de propósito: preview não carrega co-brand de cliente real.
 */
export async function buildTicketOpenedPreview(
  space: string,
): Promise<TicketOpenedPreview> {
  const form = getTicketForm(space);
  if (!form || !form.enabled) {
    throw new BadRequestError(
      "Este espaço não usa o módulo de Chamados — sem template de abertura.",
    );
  }
  const cfg = await brandedConfig(space, form, null);
  const ticket = previewTicketOpenedFixture(space);
  const panelUrl =
    "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview";
  return {
    eventKey: "ticket.opened",
    subject: teamSubject(ticket, cfg),
    html: renderTeamEmail(ticket, cfg, panelUrl),
    panelUrl,
  };
}
