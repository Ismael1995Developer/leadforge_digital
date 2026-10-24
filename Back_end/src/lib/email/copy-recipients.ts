/**
 * Destinatários de cópia normalizados (Central de E-mails, Etapa 5).
 *
 * Precedência no resolve: ver `resolve-dispatch.ts`.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import {
  getSpace,
  type ClientScope,
  type SpaceId,
} from "@backend/lib/spaces/config";
import {
  EMAIL_EVENTS,
  isCcDispatchSupported,
  isConfigurableEmailEvent,
  isEmailEventKey,
  type EmailEventKey,
} from "./events";
import { normalizeCcEmail } from "./cc";

export interface EmailCopyRecipientDTO {
  id: string;
  space: string;
  clientId: string | null;
  name: string;
  email: string;
  active: boolean;
  eventKeys: EmailEventKey[];
}

function assertSpaceId(space: string): SpaceId {
  const cfg = getSpace(space);
  return cfg.id;
}

export function getSpaceClientScope(space: string): ClientScope {
  return getSpace(space).clientScope;
}

function assertEventKeysWritable(keys: string[]): EmailEventKey[] {
  const out: EmailEventKey[] = [];
  const seen = new Set<string>();
  for (const raw of keys) {
    if (typeof raw !== "string" || !isEmailEventKey(raw)) {
      throw new BadRequestError("Evento de e-mail desconhecido.");
    }
    if (!isConfigurableEmailEvent(raw) || !isCcDispatchSupported(raw)) {
      throw new BadRequestError(
        EMAIL_EVENTS[raw].ccBlockedNote ??
          "Este evento não aceita destinatários em cópia.",
      );
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

async function assertClientInSpace(
  tenantId: string,
  space: string,
  clientId: string,
): Promise<void> {
  const client = await prisma.client.findFirst({
    where: {
      id: clientId,
      tenantId,
      space,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!client) {
    throw new BadRequestError(
      "Cliente inválido para este Space — ou não existe, ou pertence a outro espaço.",
    );
  }
}

/**
 * Valida e normaliza clientId conforme o clientScope do Space.
 * DEDICATED: força null. MULTI: null (equipe) ou Client do Space. NONE: erro.
 */
export async function resolveRecipientClientId(
  tenantId: string,
  space: string,
  clientId: string | null | undefined,
): Promise<string | null> {
  assertSpaceId(space);
  const scope = getSpaceClientScope(space);
  if (scope === "NONE") {
    throw new BadRequestError(
      "Este Space não usa destinatários de cópia da Central de E-mails.",
    );
  }
  if (scope === "DEDICATED_CLIENT") {
    if (clientId) {
      throw new BadRequestError(
        "Neste Space os destinatários de cópia são só do Space — sem Client.",
      );
    }
    return null;
  }
  // MULTI_CLIENT
  if (!clientId) return null;
  await assertClientInSpace(tenantId, space, clientId);
  return clientId;
}

function toDto(row: {
  id: string;
  space: string;
  clientId: string | null;
  name: string;
  email: string;
  active: boolean;
  events: { eventKey: string }[];
}): EmailCopyRecipientDTO {
  return {
    id: row.id,
    space: row.space,
    clientId: row.clientId,
    name: row.name,
    email: row.email,
    active: row.active,
    eventKeys: row.events
      .map((e) => e.eventKey)
      .filter((k): k is EmailEventKey => isEmailEventKey(k)),
  };
}

/** Lista recipients do Space; opcionalmente filtra por clientId (null = só Space-wide). */
export async function listEmailCopyRecipients(
  tenantId: string,
  space: string,
  opts?: { clientId?: string | null; includeInactive?: boolean },
): Promise<EmailCopyRecipientDTO[]> {
  assertSpaceId(space);
  const where: {
    tenantId: string;
    space: string;
    clientId?: string | null;
    active?: boolean;
  } = { tenantId, space };
  if (opts && "clientId" in opts) {
    where.clientId = opts.clientId ?? null;
  }
  if (!opts?.includeInactive) {
    where.active = true;
  }
  const rows = await prisma.emailCopyRecipient.findMany({
    where,
    include: { events: { select: { eventKey: true } } },
    orderBy: [{ name: "asc" }, { email: "asc" }],
  });
  return rows.map(toDto);
}

/** Space-wide + (se clientId) do Client — para a UI MULTI em duas faixas. */
export async function listEmailCopyRecipientsForMatrix(
  tenantId: string,
  space: string,
  clientId: string | null,
): Promise<{
  spaceWide: EmailCopyRecipientDTO[];
  clientScoped: EmailCopyRecipientDTO[];
}> {
  const scope = getSpaceClientScope(space);
  const spaceWide = await listEmailCopyRecipients(tenantId, space, {
    clientId: null,
    includeInactive: true,
  });
  if (scope !== "MULTI_CLIENT" || !clientId) {
    return { spaceWide, clientScoped: [] };
  }
  await assertClientInSpace(tenantId, space, clientId);
  const clientScoped = await listEmailCopyRecipients(tenantId, space, {
    clientId,
    includeInactive: true,
  });
  return { spaceWide, clientScoped };
}

export async function createEmailCopyRecipient(
  tenantId: string,
  space: string,
  input: {
    name: string;
    email: string;
    clientId?: string | null;
    eventKeys?: string[];
    active?: boolean;
  },
): Promise<EmailCopyRecipientDTO> {
  const clientId = await resolveRecipientClientId(
    tenantId,
    space,
    input.clientId,
  );
  const email = normalizeCcEmail(input.email);
  if (!email) {
    throw new BadRequestError("Informe um e-mail de cópia válido.");
  }
  const name = input.name.trim();
  if (!name || name.length > 120) {
    throw new BadRequestError("Informe um nome com até 120 caracteres.");
  }
  const eventKeys = assertEventKeysWritable(input.eventKeys ?? []);

  try {
    const row = await prisma.emailCopyRecipient.create({
      data: {
        tenantId,
        space,
        clientId,
        name,
        email,
        active: input.active !== false,
        events: {
          create: eventKeys.map((eventKey) => ({ eventKey })),
        },
      },
      include: { events: { select: { eventKey: true } } },
    });
    return toDto(row);
  } catch (e: unknown) {
    if (
      e &&
      typeof e === "object" &&
      "code" in e &&
      (e as { code: string }).code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe um destinatário com este e-mail neste escopo.",
      );
    }
    throw e;
  }
}

export async function updateEmailCopyRecipient(
  tenantId: string,
  space: string,
  id: string,
  input: {
    name?: string;
    email?: string;
    active?: boolean;
    eventKeys?: string[];
  },
): Promise<EmailCopyRecipientDTO> {
  const existing = await prisma.emailCopyRecipient.findFirst({
    where: { id, tenantId, space },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Destinatário não encontrado.");

  const data: {
    name?: string;
    email?: string;
    active?: boolean;
  } = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name || name.length > 120) {
      throw new BadRequestError("Informe um nome com até 120 caracteres.");
    }
    data.name = name;
  }
  if (input.email !== undefined) {
    const email = normalizeCcEmail(input.email);
    if (!email) {
      throw new BadRequestError("Informe um e-mail de cópia válido.");
    }
    data.email = email;
  }
  if (input.active !== undefined) data.active = input.active;

  const eventKeys =
    input.eventKeys !== undefined
      ? assertEventKeysWritable(input.eventKeys)
      : null;

  try {
    const row = await prisma.$transaction(async (tx) => {
      if (eventKeys) {
        await tx.emailCopyRecipientEvent.deleteMany({
          where: { recipientId: id },
        });
        if (eventKeys.length) {
          await tx.emailCopyRecipientEvent.createMany({
            data: eventKeys.map((eventKey) => ({ recipientId: id, eventKey })),
          });
        }
      }
      return tx.emailCopyRecipient.update({
        where: { id },
        data,
        include: { events: { select: { eventKey: true } } },
      });
    });
    return toDto(row);
  } catch (e: unknown) {
    if (
      e &&
      typeof e === "object" &&
      "code" in e &&
      (e as { code: string }).code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe um destinatário com este e-mail neste escopo.",
      );
    }
    throw e;
  }
}

export async function setEmailCopyRecipientEvents(
  tenantId: string,
  space: string,
  id: string,
  eventKeys: string[],
): Promise<EmailCopyRecipientDTO> {
  return updateEmailCopyRecipient(tenantId, space, id, { eventKeys });
}
