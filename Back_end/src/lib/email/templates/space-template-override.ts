/**
 * Persistência de SpaceEmailTemplateOverride — Etapa 9A+.
 *
 * Config/preview sempre disponíveis. Consumo no envio real (ticket.opened /
 * billing.charge_issued / billing.payment_confirmed / client.welcome) depende de `EMAIL_TEMPLATE_OVERRIDES_ENABLED`
 * (default off).
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { isEmailEventKey, type EmailEventKey } from "@backend/lib/email/events";
import {
  assertHrefPlaceholdersAreUrls,
  assertTemplateVariablesAllowed,
  listAllowedTemplateVariables,
  listTemplateVariableDefs,
} from "./variables";
import {
  assertEmailBodyIsFragment,
  sanitizeTransactionalEmailHtml,
} from "./sanitize";

/** Eventos com override de template liberado (9A+ / Etapa 10–11). */
const TEMPLATE_OVERRIDE_EVENTS = new Set<EmailEventKey>([
  "ticket.opened",
  "billing.charge_issued",
  "billing.payment_confirmed",
  "client.welcome",
]);

export function isTemplateOverrideSupported(eventKey: EmailEventKey): boolean {
  return TEMPLATE_OVERRIDE_EVENTS.has(eventKey);
}

export interface SpaceEmailTemplateOverrideDTO {
  eventKey: EmailEventKey;
  space: string;
  subjectTemplate: string | null;
  bodyTemplate: string | null;
  active: boolean;
  /** Há linha ativa no banco. */
  configured: boolean;
  source: "SYSTEM" | "SPACE_OVERRIDE";
  sourceLabel: "Padrão do sistema" | "Personalizado para este Space";
  allowedVariables: readonly string[];
  variableDefs: ReturnType<typeof listTemplateVariableDefs>;
  /** Última gravação removeu elementos na sanitização (eco da resposta PUT). */
  sanitizationStripped?: boolean;
}

function systemDto(
  eventKey: EmailEventKey,
  space: string,
): SpaceEmailTemplateOverrideDTO {
  return {
    eventKey,
    space,
    subjectTemplate: null,
    bodyTemplate: null,
    active: false,
    configured: false,
    source: "SYSTEM",
    sourceLabel: "Padrão do sistema",
    allowedVariables: listAllowedTemplateVariables(eventKey),
    variableDefs: listTemplateVariableDefs(eventKey),
  };
}

function requireSupported(eventKey: EmailEventKey): void {
  if (!isEmailEventKey(eventKey)) {
    throw new BadRequestError("Evento de e-mail desconhecido.");
  }
  if (!isTemplateOverrideSupported(eventKey)) {
    throw new BadRequestError(
      "Override de template ainda não disponível para este evento.",
    );
  }
}

export async function getSpaceEmailTemplateOverride(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
): Promise<SpaceEmailTemplateOverrideDTO> {
  requireSupported(eventKey);
  const row = await prisma.spaceEmailTemplateOverride.findUnique({
    where: {
      tenantId_space_eventKey: { tenantId, space, eventKey },
    },
    select: {
      subjectTemplate: true,
      bodyTemplate: true,
      active: true,
    },
  });
  if (!row || !row.active) {
    return systemDto(eventKey, space);
  }
  return {
    eventKey,
    space,
    subjectTemplate: row.subjectTemplate,
    bodyTemplate: row.bodyTemplate,
    active: true,
    configured: true,
    source: "SPACE_OVERRIDE",
    sourceLabel: "Personalizado para este Space",
    allowedVariables: listAllowedTemplateVariables(eventKey),
    variableDefs: listTemplateVariableDefs(eventKey),
  };
}

/**
 * Valida + sanitiza + upsert. Armazena versão já sanitizada.
 */
export async function saveSpaceEmailTemplateOverride(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
  input: { subjectTemplate: string; bodyTemplate: string },
  actorId?: string,
): Promise<SpaceEmailTemplateOverrideDTO> {
  requireSupported(eventKey);

  const subjectRaw = String(input.subjectTemplate ?? "").trim();
  const bodyRaw = String(input.bodyTemplate ?? "");

  if (!subjectRaw) {
    throw new BadRequestError("Assunto do template é obrigatório.");
  }
  if (subjectRaw.length > 200) {
    throw new BadRequestError("Assunto do template é longo demais.");
  }
  if (/[<>]/.test(subjectRaw)) {
    throw new BadRequestError("Assunto não pode conter HTML.");
  }
  if (/[\r\n\u0000]/.test(subjectRaw)) {
    throw new BadRequestError(
      "Assunto contém caracteres de controle inválidos.",
    );
  }
  if (!bodyRaw.trim()) {
    throw new BadRequestError("Corpo do template é obrigatório.");
  }
  if (bodyRaw.length > 50_000) {
    throw new BadRequestError("Corpo do template é longo demais.");
  }

  // Fragmento apenas — layout/branding no código.
  assertEmailBodyIsFragment(bodyRaw);

  // 1. validar placeholders
  assertTemplateVariablesAllowed(eventKey, subjectRaw);
  assertTemplateVariablesAllowed(eventKey, bodyRaw);
  assertHrefPlaceholdersAreUrls(eventKey, bodyRaw);

  // 2–3. sanitizar e armazenar versão limpa (só o fragmento)
  const { html: bodyTemplate, stripped } =
    sanitizeTransactionalEmailHtml(bodyRaw);
  if (!bodyTemplate.trim()) {
    throw new BadRequestError(
      "Corpo do template ficou vazio após a sanitização.",
    );
  }
  // Revalidar após sanitização (parser pode alterar estrutura)
  assertTemplateVariablesAllowed(eventKey, bodyTemplate);
  assertHrefPlaceholdersAreUrls(eventKey, bodyTemplate);

  const row = await prisma.spaceEmailTemplateOverride.upsert({
    where: {
      tenantId_space_eventKey: { tenantId, space, eventKey },
    },
    create: {
      tenantId,
      space,
      eventKey,
      subjectTemplate: subjectRaw,
      bodyTemplate,
      active: true,
      createdById: actorId ?? null,
      updatedById: actorId ?? null,
    },
    update: {
      subjectTemplate: subjectRaw,
      bodyTemplate,
      active: true,
      updatedById: actorId ?? null,
    },
    select: {
      subjectTemplate: true,
      bodyTemplate: true,
      active: true,
    },
  });

  return {
    eventKey,
    space,
    subjectTemplate: row.subjectTemplate,
    bodyTemplate: row.bodyTemplate,
    active: row.active,
    configured: true,
    source: "SPACE_OVERRIDE",
    sourceLabel: "Personalizado para este Space",
    allowedVariables: listAllowedTemplateVariables(eventKey),
    variableDefs: listTemplateVariableDefs(eventKey),
    sanitizationStripped: stripped,
  };
}

/** Remove override → volta ao CODE_RENDERER. */
export async function clearSpaceEmailTemplateOverride(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
): Promise<SpaceEmailTemplateOverrideDTO> {
  requireSupported(eventKey);
  await prisma.spaceEmailTemplateOverride.deleteMany({
    where: { tenantId, space, eventKey },
  });
  return systemDto(eventKey, space);
}

/**
 * Lookup interno para resolve — só linha ativa e válida.
 * Cross-tenant/space: sempre filtrado por tenantId+space na query.
 */
export async function findActiveTemplateOverride(input: {
  tenantId: string;
  space: string;
  eventKey: EmailEventKey;
}): Promise<{ subjectTemplate: string; bodyTemplate: string } | null> {
  const lookup = await lookupSpaceEmailTemplateOverride(input);
  if (lookup.status !== "ACTIVE") return null;
  return {
    subjectTemplate: lookup.subjectTemplate,
    bodyTemplate: lookup.bodyTemplate,
  };
}

/**
 * Lookup discriminado para o dispatch (Etapa 9C) — distingue ausente vs inativo.
 */
export type TemplateOverrideLookup =
  | {
      status: "ACTIVE";
      subjectTemplate: string;
      bodyTemplate: string;
    }
  | { status: "NOT_FOUND" }
  | { status: "INACTIVE" }
  | { status: "EMPTY" };

export async function lookupSpaceEmailTemplateOverride(input: {
  tenantId: string;
  space: string;
  eventKey: EmailEventKey;
}): Promise<TemplateOverrideLookup> {
  if (!isTemplateOverrideSupported(input.eventKey)) {
    return { status: "NOT_FOUND" };
  }
  const row = await prisma.spaceEmailTemplateOverride.findUnique({
    where: {
      tenantId_space_eventKey: {
        tenantId: input.tenantId,
        space: input.space,
        eventKey: input.eventKey,
      },
    },
    select: {
      subjectTemplate: true,
      bodyTemplate: true,
      active: true,
    },
  });
  if (!row) return { status: "NOT_FOUND" };
  if (!row.active) return { status: "INACTIVE" };
  if (!row.subjectTemplate.trim() || !row.bodyTemplate.trim()) {
    return { status: "EMPTY" };
  }
  return {
    status: "ACTIVE",
    subjectTemplate: row.subjectTemplate,
    bodyTemplate: row.bodyTemplate,
  };
}
