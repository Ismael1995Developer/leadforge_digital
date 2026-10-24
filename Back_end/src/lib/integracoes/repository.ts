/**
 * Repositório das Integrações do cliente — persistência no PostgreSQL (Prisma).
 * Mesmo padrão de lib/calendario-editorial/repository.ts (scoped por
 * tenantId/space via getActiveSpaceId, soft delete). Uma linha por
 * cliente+plataforma (@@unique). O upsert REVIVE uma integração soft-deletada
 * em vez de esbarrar no unique.
 */

import { prisma } from "@backend/lib/prisma";
import type { ClientIntegration, Prisma } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getClient } from "@backend/lib/clientes/repository";
import {
  INTEGRATION_PLATFORMS,
  type ClientIntegrationDTO,
  type ConfigurableIntegrationPlatform,
} from "./types";
import type { IntegrationUpsertInput } from "./validation";

function isConfigurablePlatform(
  value: string,
): value is ConfigurableIntegrationPlatform {
  return (INTEGRATION_PLATFORMS as readonly string[]).includes(value);
}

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
  const tenantId = await getCurrentTenantId();
  const rows = await prisma.clientIntegration.findMany({
    where: { tenantId, space, clientId, deletedAt: null },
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
  const tenantId = await getCurrentTenantId();
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const config = (input.config ?? undefined) as
    | Prisma.InputJsonValue
    | undefined;

  const existing = await prisma.clientIntegration.findFirst({
    where: { tenantId, space, clientId, platform: input.platform },
    select: {
      id: true,
      externalId: true,
      status: true,
      deletedAt: true,
    },
  });

  const externalIdChanged = existing?.externalId !== (input.externalId ?? null);
  const umamiStatus =
    input.platform === "UMAMI"
      ? input.status === "DISABLED"
        ? "DISABLED"
        : !existing ||
            existing.deletedAt ||
            externalIdChanged ||
            existing.status === "DISABLED"
          ? "PENDING"
          : existing.status
      : input.status;

  const data = {
    externalId: input.externalId ?? null,
    externalName: input.externalName ?? null,
    ...(umamiStatus ? { status: umamiStatus } : {}),
    ...(input.platform === "UMAMI" && externalIdChanged
      ? { lastError: null, lastSyncAt: null }
      : {}),
    ...(config !== undefined ? { config } : {}),
  };

  const row = existing
    ? await prisma.clientIntegration.update({
        where: { id: existing.id },
        data: { ...data, deletedAt: null },
      })
    : await prisma.clientIntegration.create({
        data: {
          tenantId,
          space,
          clientId,
          platform: input.platform,
          status: umamiStatus ?? "PENDING",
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
  // ALLOWLIST: esta rota aceita qualquer usuário autenticado, então só remove
  // as plataformas da ficha genérica. Postiz, Bolten e qualquer provider novo
  // têm fluxo próprio (admin, com validação no provider) e nunca caem aqui —
  // uma lista de recusados esqueceria o próximo provider.
  if (!isConfigurablePlatform(platform)) {
    throw new BadRequestError(
      "Esta integração é removida pela seção própria da aba Integrações.",
    );
  }
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const existing = await prisma.clientIntegration.findFirst({
    where: {
      tenantId,
      space,
      clientId,
      platform,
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
