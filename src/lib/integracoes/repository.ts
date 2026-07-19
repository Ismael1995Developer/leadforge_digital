/**
 * Repositório das Integrações do cliente — persistência no PostgreSQL (Prisma).
 * Mesmo padrão de lib/calendario-editorial/repository.ts (scoped por
 * tenantId/space via getActiveSpaceId, soft delete). Uma linha por
 * cliente+plataforma (@@unique). O upsert REVIVE uma integração soft-deletada
 * em vez de esbarrar no unique.
 */

import { prisma } from "@/lib/prisma";
import type { ClientIntegration, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getClient } from "@/lib/clientes/repository";
import type { ClientIntegrationDTO } from "./types";
import type { IntegrationUpsertInput } from "./validation";

const TENANT_ID = "leadforge";

function toDTO(i: ClientIntegration): ClientIntegrationDTO {
  return {
    id: i.id,
    tenantId: i.tenantId,
    space: i.space,
    clientId: i.clientId,
    platform: i.platform,
    externalId: i.externalId,
    externalName: i.externalName,
    status: i.status,
    lastError: i.lastError,
    createdById: i.createdById,
    config: (i.config as Record<string, unknown> | null) ?? null,
    lastSyncAt: i.lastSyncAt ? i.lastSyncAt.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

/** Integrações ativas (não deletadas) de um cliente. */
export async function listIntegrations(
  clientId: string,
): Promise<ClientIntegrationDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.clientIntegration.findMany({
    where: { tenantId: TENANT_ID, space, clientId, deletedAt: null },
    orderBy: { platform: "asc" },
  });
  return rows.map(toDTO);
}

/**
 * Cria ou atualiza a integração de UMA plataforma do cliente. Não usa
 * prisma.upsert porque a linha pode existir soft-deletada (o unique
 * clientId+platform ainda a ocupa) — então buscamos e revivemos.
 */
export async function upsertIntegration(
  clientId: string,
  input: IntegrationUpsertInput,
): Promise<ClientIntegrationDTO> {
  const space = await getActiveSpaceId();
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const config = (input.config ?? undefined) as
    | Prisma.InputJsonValue
    | undefined;

  const existing = await prisma.clientIntegration.findFirst({
    where: { tenantId: TENANT_ID, clientId, platform: input.platform },
    select: { id: true },
  });

  const data = {
    externalId: input.externalId ?? null,
    externalName: input.externalName ?? null,
    ...(input.status ? { status: input.status } : {}),
    ...(config !== undefined ? { config } : {}),
  };

  const row = existing
    ? await prisma.clientIntegration.update({
        where: { id: existing.id },
        data: { ...data, deletedAt: null },
      })
    : await prisma.clientIntegration.create({
        data: {
          tenantId: TENANT_ID,
          space,
          clientId,
          platform: input.platform,
          status: input.status ?? "PENDING",
          externalId: input.externalId ?? null,
          externalName: input.externalName ?? null,
          ...(config !== undefined ? { config } : {}),
        },
      });

  return toDTO(row);
}

/** Remove (soft delete) a integração de uma plataforma do cliente. */
export async function deleteIntegration(
  clientId: string,
  platform: string,
): Promise<void> {
  const space = await getActiveSpaceId();
  const existing = await prisma.clientIntegration.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      platform: platform as IntegrationUpsertInput["platform"],
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Integração não encontrada");
  await prisma.clientIntegration.update({
    where: { id: existing.id },
    data: { deletedAt: new Date() },
  });
}
