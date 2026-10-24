/**
 * Destinatário PRINCIPAL funcional por Client (Central Etapa 12).
 *
 * Regra: functionalRecipient ?? Client.email
 * Distinto de EmailCopyRecipient (CC).
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { normalizeCcEmail } from "./cc";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  EMAIL_FUNCTIONAL_PURPOSE_META,
  isEmailFunctionalPurpose,
  isPrimaryOverrideAllowed,
  listEmailFunctionalPurposes,
  type EmailFunctionalPurpose,
} from "./functional-purposes";

export type PrimaryEmailSource = "FUNCTIONAL" | "CLIENT_DEFAULT" | "NONE";

export interface ResolveClientPrimaryEmailResult {
  email: string | null;
  source: PrimaryEmailSource;
  purpose: EmailFunctionalPurpose;
}

export interface ClientFunctionalRecipientDTO {
  purpose: EmailFunctionalPurpose;
  label: string;
  status: "AVAILABLE" | "RESERVED";
  primaryOverrideAllowed: boolean;
  blockedNote: string | null;
  /** Override configurado (ativo). null = usando padrão do cadastro. */
  configuredEmail: string | null;
  configuredName: string | null;
  active: boolean;
  /** E-mail atual do Client (fallback dinâmico — nunca copiado para a tabela). */
  clientDefaultEmail: string | null;
  /** E-mail que será usado no próximo envio desta finalidade (se override permitido). */
  effectiveEmail: string | null;
  effectiveSource: PrimaryEmailSource;
}

function assertSpaceId(space: string): SpaceId {
  return getSpace(space).id;
}

/** Um endereço principal — reutiliza a disciplina de normalizeCcEmail. */
export function normalizePrimaryEmail(raw: string): string {
  const email = normalizeCcEmail(raw);
  if (!email) {
    throw new BadRequestError("Informe um e-mail principal válido.");
  }
  return email;
}

async function requireClientInSpace(
  tenantId: string,
  space: string,
  clientId: string,
): Promise<{ id: string; email: string | null; companyName: string }> {
  const client = await prisma.client.findFirst({
    where: {
      id: clientId,
      tenantId,
      space,
      deletedAt: null,
    },
    select: { id: true, email: true, companyName: true },
  });
  if (!client) {
    throw new NotFoundError(
      "Cliente não encontrado neste Space (ou pertence a outro tenant/espaço).",
    );
  }
  return client;
}

function requirePurpose(raw: string): EmailFunctionalPurpose {
  if (!isEmailFunctionalPurpose(raw)) {
    throw new BadRequestError("Finalidade de destinatário desconhecida.");
  }
  return raw;
}

/**
 * Resolve o TO principal para uma finalidade.
 * Nunca cruza tenant/space. Não aplica override se a finalidade for RESERVED.
 */
export async function resolveClientPrimaryEmail(input: {
  tenantId: string;
  space: string;
  clientId: string;
  purpose: string;
}): Promise<ResolveClientPrimaryEmailResult> {
  const space = assertSpaceId(input.space);
  const purpose = requirePurpose(input.purpose);

  const client = await prisma.client.findFirst({
    where: {
      id: input.clientId,
      tenantId: input.tenantId,
      space,
      deletedAt: null,
    },
    select: { id: true, email: true },
  });

  if (!client) {
    return { email: null, source: "NONE", purpose };
  }

  if (isPrimaryOverrideAllowed(purpose)) {
    const row = await prisma.clientFunctionalEmailRecipient.findFirst({
      where: {
        tenantId: input.tenantId,
        space,
        clientId: client.id,
        purpose,
        active: true,
      },
      select: { email: true },
    });
    const functional = row?.email?.trim().toLowerCase() || null;
    if (functional) {
      return { email: functional, source: "FUNCTIONAL", purpose };
    }
  }

  const fallback = client.email?.trim() || null;
  if (fallback) {
    return { email: fallback, source: "CLIENT_DEFAULT", purpose };
  }
  return { email: null, source: "NONE", purpose };
}

/** Snapshot para a UI de um Client (todas as finalidades do registry). */
export async function listClientFunctionalRecipientsForClient(
  tenantId: string,
  space: string,
  clientId: string,
): Promise<{
  clientId: string;
  companyName: string;
  clientDefaultEmail: string | null;
  purposes: ClientFunctionalRecipientDTO[];
}> {
  const spaceId = assertSpaceId(space);
  const client = await requireClientInSpace(tenantId, spaceId, clientId);

  const rows = await prisma.clientFunctionalEmailRecipient.findMany({
    where: {
      tenantId,
      space: spaceId,
      clientId: client.id,
    },
    select: {
      purpose: true,
      email: true,
      name: true,
      active: true,
    },
  });
  const byPurpose = new Map(
    rows
      .filter((r) => isEmailFunctionalPurpose(r.purpose))
      .map((r) => [r.purpose as EmailFunctionalPurpose, r]),
  );

  const purposes: ClientFunctionalRecipientDTO[] =
    listEmailFunctionalPurposes().map(({ purpose, meta }) => {
      const row = byPurpose.get(purpose);
      const configured =
        row && row.active ? row.email.trim().toLowerCase() : null;
      const clientDefault = client.email?.trim() || null;

      let effectiveEmail: string | null = null;
      let effectiveSource: PrimaryEmailSource = "NONE";
      if (meta.primaryOverrideAllowed && configured) {
        effectiveEmail = configured;
        effectiveSource = "FUNCTIONAL";
      } else if (clientDefault) {
        effectiveEmail = clientDefault;
        effectiveSource = "CLIENT_DEFAULT";
      }

      return {
        purpose,
        label: meta.label,
        status: meta.status,
        primaryOverrideAllowed: meta.primaryOverrideAllowed,
        blockedNote: meta.blockedNote ?? null,
        configuredEmail: configured,
        configuredName: row?.active ? (row.name ?? null) : null,
        active: Boolean(row?.active && configured),
        clientDefaultEmail: clientDefault,
        effectiveEmail,
        effectiveSource,
      };
    });

  return {
    clientId: client.id,
    companyName: client.companyName,
    clientDefaultEmail: client.email?.trim() || null,
    purposes,
  };
}

/**
 * Upsert do destinatário funcional. Só finalidades com primaryOverrideAllowed.
 */
export async function upsertClientFunctionalRecipient(
  tenantId: string,
  space: string,
  input: {
    clientId: string;
    purpose: string;
    email: string;
    name?: string | null;
    actorId?: string | null;
  },
): Promise<ClientFunctionalRecipientDTO> {
  const spaceId = assertSpaceId(space);
  const purpose = requirePurpose(input.purpose);
  if (!isPrimaryOverrideAllowed(purpose)) {
    throw new BadRequestError(
      EMAIL_FUNCTIONAL_PURPOSE_META[purpose].blockedNote ??
        "Esta finalidade não aceita destinatário principal configurável.",
    );
  }

  await requireClientInSpace(tenantId, spaceId, input.clientId);
  const email = normalizePrimaryEmail(input.email);
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 120)
      : null;

  await prisma.clientFunctionalEmailRecipient.upsert({
    where: {
      tenantId_space_clientId_purpose: {
        tenantId,
        space: spaceId,
        clientId: input.clientId,
        purpose,
      },
    },
    create: {
      tenantId,
      space: spaceId,
      clientId: input.clientId,
      purpose,
      email,
      name,
      active: true,
      createdById: input.actorId ?? null,
      updatedById: input.actorId ?? null,
    },
    update: {
      email,
      name,
      active: true,
      updatedById: input.actorId ?? null,
    },
  });

  await logCommercialEvent({
    tenantId,
    space: spaceId,
    type: "client.functional_email_set",
    message: `Destinatário principal funcional ${purpose} configurado.`,
    userId: input.actorId,
    metadata: { clientId: input.clientId, purpose, action: "upsert" },
  });

  const snap = await listClientFunctionalRecipientsForClient(
    tenantId,
    spaceId,
    input.clientId,
  );
  return snap.purposes.find((p) => p.purpose === purpose)!;
}

/** Remove override (restaurar padrão = Client.email). */
export async function clearClientFunctionalRecipient(
  tenantId: string,
  space: string,
  input: {
    clientId: string;
    purpose: string;
    actorId?: string | null;
  },
): Promise<void> {
  const spaceId = assertSpaceId(space);
  const purpose = requirePurpose(input.purpose);
  if (!isPrimaryOverrideAllowed(purpose)) {
    throw new BadRequestError(
      EMAIL_FUNCTIONAL_PURPOSE_META[purpose].blockedNote ??
        "Esta finalidade não aceita destinatário principal configurável.",
    );
  }

  await requireClientInSpace(tenantId, spaceId, input.clientId);

  const existing = await prisma.clientFunctionalEmailRecipient.findFirst({
    where: {
      tenantId,
      space: spaceId,
      clientId: input.clientId,
      purpose,
    },
    select: { id: true },
  });
  if (!existing) return;

  await prisma.clientFunctionalEmailRecipient.delete({
    where: { id: existing.id },
  });

  await logCommercialEvent({
    tenantId,
    space: spaceId,
    type: "client.functional_email_cleared",
    message: `Destinatário principal funcional ${purpose} restaurado ao padrão do cadastro.`,
    userId: input.actorId,
    metadata: { clientId: input.clientId, purpose, action: "delete" },
  });
}
