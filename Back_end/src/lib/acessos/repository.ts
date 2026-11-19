/**
 * Repositório do Cofre de Acessos — CRUD + contagem por status.
 * Escopado pelo espaço ativo; soft delete. Não persiste senhas.
 */

import { prisma } from "@backend/lib/prisma";
import type { ClientAccess, Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { encryptSecret, decryptSecret } from "./crypto";
import type { AccessImportResult, AccessImportRow } from "./import";
import type { AccessDTO, AccessListFilters, AccessStats } from "./types";
import type { AccessCreateInput, AccessUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type AccessWithClient = ClientAccess & {
  client?: { companyName: string } | null;
};

/**
 * Serializa para a UI. Por padrão NÃO devolve a senha (lista); passe
 * `includePassword` apenas ao abrir um único acesso (GET por id).
 */
export function toAccessDTO(
  a: AccessWithClient,
  opts: { includePassword?: boolean } = {},
): AccessDTO {
  const { secretEnc, client, ...rest } = a;
  return {
    ...rest,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    deletedAt: a.deletedAt ? a.deletedAt.toISOString() : null,
    clientName: client?.companyName ?? null,
    hasPassword: Boolean(secretEnc),
    ...(opts.includePassword
      ? { password: secretEnc ? decryptSecret(secretEnc) : null }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.ClientAccessInclude;

export async function listAccesses(
  filters: AccessListFilters = {},
): Promise<AccessDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ClientAccessWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { platform: { contains: q, mode: "insensitive" } },
      { identifier: { contains: q, mode: "insensitive" } },
      { holder: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.clientAccess.findMany({
    where,
    orderBy: [{ status: "asc" }, { platform: "asc" }],
    include: includeClient,
  });
  return rows.map((r) => toAccessDTO(r));
}

export async function getAccess(id: string): Promise<AccessDTO | null> {
  const space = await getActiveSpaceId();
  const a = await prisma.clientAccess.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return a ? toAccessDTO(a, { includePassword: true }) : null;
}

export async function createAccess(
  input: AccessCreateInput,
  userId?: string,
): Promise<AccessDTO> {
  const space = await getActiveSpaceId();
  const { password, ...rest } = input;
  const a = await prisma.clientAccess.create({
    data: {
      ...(rest as Prisma.ClientAccessUncheckedCreateInput),
      ...(password ? { secretEnc: encryptSecret(password) } : {}),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toAccessDTO(a);
}

export async function importAccesses(
  rows: AccessImportRow[],
  userId?: string,
): Promise<AccessImportResult> {
  const space = await getActiveSpaceId();
  let created = 0;
  let updated = 0;

  // Feature-045.8: os existentes saem numa consulta só (antes, uma por linha).
  // O mapa também recebe o que esta importação cria: linha repetida na mesma
  // planilha atualiza o registro recém-criado, como antes.
  const keyOf = (platform: string, identifier: string | null) =>
    JSON.stringify([platform, identifier]);
  const platforms = [...new Set(rows.map((r) => r.data.platform))];
  const existingByKey = new Map<string, string>();
  if (platforms.length > 0) {
    const found = await prisma.clientAccess.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        platform: { in: platforms },
        deletedAt: null,
      },
      select: { id: true, platform: true, identifier: true },
    });
    for (const f of found) {
      const k = keyOf(f.platform, f.identifier);
      if (!existingByKey.has(k)) existingByKey.set(k, f.id);
    }
  }

  for (const row of rows) {
    const { password, ...rest } = row.data;
    const key = keyOf(row.data.platform, row.data.identifier ?? null);
    const existingId = existingByKey.get(key);
    const existing = existingId ? { id: existingId } : null;

    const baseData = {
      ...(rest as Prisma.ClientAccessUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    };

    if (existing) {
      await prisma.clientAccess.update({
        where: { id: existing.id },
        data: {
          ...(rest as Prisma.ClientAccessUncheckedUpdateInput),
          ...(password ? { secretEnc: encryptSecret(password) } : {}),
        },
      });
      updated += 1;
      continue;
    }

    const novo = await prisma.clientAccess.create({
      data: {
        ...baseData,
        ...(password ? { secretEnc: encryptSecret(password) } : {}),
      },
      select: { id: true },
    });
    existingByKey.set(key, novo.id);
    created += 1;
  }

  return {
    parsed: rows.length,
    created,
    updated,
    skipped: 0,
    errors: [],
  };
}

export async function updateAccess(
  id: string,
  input: AccessUpdateInput,
): Promise<AccessDTO> {
  const existing = await getAccess(id);
  if (!existing) throw new NotFoundError("Acesso não encontrado");
  const { password, ...rest } = input;
  const a = await prisma.clientAccess.update({
    where: { id },
    data: {
      ...(rest as Prisma.ClientAccessUncheckedUpdateInput),
      // Só re-cifra quando uma nova senha é informada (vazio = mantém).
      ...(password ? { secretEnc: encryptSecret(password) } : {}),
    },
    include: includeClient,
  });
  return toAccessDTO(a);
}

export async function softDeleteAccess(id: string): Promise<void> {
  const existing = await getAccess(id);
  if (!existing) throw new NotFoundError("Acesso não encontrado");
  await prisma.clientAccess.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function getAccessStats(): Promise<AccessStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.clientAccess.groupBy({
    by: ["status"],
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    _count: { _all: true },
  });
  const count = (s: string) =>
    rows.find((r) => r.status === s)?._count._all ?? 0;
  const active = count("ACTIVE");
  const pending = count("PENDING") + count("REQUESTED") + count("RECEIVED");
  const total = rows.reduce((sum, r) => sum + r._count._all, 0);
  return { total, active, pending };
}
