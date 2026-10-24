/**
 * Persistência de `SpaceEmailEventConfig` — CC por evento e Space.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import {
  EMAIL_EVENTS,
  isCcDispatchSupported,
  isConfigurableEmailEvent,
  parseEmailEventKey,
  type EmailEventKey,
} from "./events";
import { normalizeCcEmails } from "./cc";

export interface SpaceEmailEventConfigDTO {
  eventKey: EmailEventKey;
  space: string;
  ccEmails: string[];
  /** Sem linha no banco = fallback (comportamento legado). */
  configured: boolean;
}

export async function getSpaceEmailEventConfig(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
): Promise<SpaceEmailEventConfigDTO> {
  const row = await prisma.spaceEmailEventConfig.findUnique({
    where: {
      tenantId_space_eventKey: { tenantId, space, eventKey },
    },
    select: { ccEmails: true },
  });
  return {
    eventKey,
    space,
    ccEmails: row?.ccEmails ?? [],
    configured: Boolean(row),
  };
}

/**
 * Upsert da configuração. `ccEmails: []` grava linha vazia (explícito "sem
 * CC") — diferente de apagar a linha; o efeito no envio é o mesmo. Para
 * "restaurar padrão" (sem linha), use `clearSpaceEmailEventConfig`.
 */
export async function saveSpaceEmailEventConfig(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
  input: { ccEmails: unknown },
  updatedById?: string,
): Promise<SpaceEmailEventConfigDTO> {
  if (!isConfigurableEmailEvent(eventKey)) {
    throw new BadRequestError(
      "Este evento de e-mail ainda não aceita configuração.",
    );
  }
  if (!isCcDispatchSupported(eventKey)) {
    throw new BadRequestError(
      EMAIL_EVENTS[eventKey].ccBlockedNote ??
        "Este evento não aceita cópia (CC): o conteúdo é exclusivo do destinatário principal.",
    );
  }
  const ccEmails = normalizeCcEmails(input.ccEmails);
  const row = await prisma.spaceEmailEventConfig.upsert({
    where: {
      tenantId_space_eventKey: { tenantId, space, eventKey },
    },
    create: {
      tenantId,
      space,
      eventKey,
      ccEmails,
      updatedById: updatedById ?? null,
    },
    update: {
      ccEmails,
      updatedById: updatedById ?? null,
    },
    select: { ccEmails: true },
  });
  return {
    eventKey,
    space,
    ccEmails: row.ccEmails,
    configured: true,
  };
}

/** Remove a linha — o envio volta ao fallback (sem CC). */
export async function clearSpaceEmailEventConfig(
  tenantId: string,
  space: string,
  eventKey: EmailEventKey,
): Promise<SpaceEmailEventConfigDTO> {
  if (!isConfigurableEmailEvent(eventKey)) {
    throw new BadRequestError(
      "Este evento de e-mail ainda não aceita configuração.",
    );
  }
  await prisma.spaceEmailEventConfig.deleteMany({
    where: { tenantId, space, eventKey },
  });
  return {
    eventKey,
    space,
    ccEmails: [],
    configured: false,
  };
}

/** Parse da rota: eventKey inválido → null (a rota responde 400). */
export function requireEmailEventKey(raw: string): EmailEventKey {
  const key = parseEmailEventKey(raw);
  if (!key) {
    throw new BadRequestError("Evento de e-mail desconhecido.");
  }
  return key;
}
