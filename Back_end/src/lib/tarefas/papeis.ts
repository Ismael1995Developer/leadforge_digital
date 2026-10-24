/**
 * LeadForge Tarefas — Fase 10: catálogo de funções/papéis (§17-19).
 * `TeamRole` resolve pra UMA pessoa por vez (`currentUserId`) — diferente
 * de `UserSpaceRole` (vínculo financeiro/RH, 1 por pessoa por espaço).
 * Escopado pelo espaço ativo; soft delete.
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import type { TeamRole } from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

const TENANT_ID = "leadforge";

export interface TeamRoleDTO {
  id: string;
  tenantId: string;
  space: string;
  name: string;
  currentUserId: string | null;
  currentUserName: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const createTeamRoleSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da função").max(120),
  currentUserId: z.preprocess(emptyToUndef, z.string().optional()),
});
export const updateTeamRoleSchema = createTeamRoleSchema.partial();

export type TeamRoleCreateInput = z.infer<typeof createTeamRoleSchema>;
export type TeamRoleUpdateInput = z.infer<typeof updateTeamRoleSchema>;

function toDTO(r: TeamRole, currentUserName: string | null): TeamRoleDTO {
  return {
    ...r,
    currentUserName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null,
  };
}

async function withUserNames(roles: TeamRole[]): Promise<TeamRoleDTO[]> {
  const userIds = [
    ...new Set(roles.map((r) => r.currentUserId).filter(Boolean)),
  ] as string[];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  return roles.map((r) =>
    toDTO(r, r.currentUserId ? (nameById.get(r.currentUserId) ?? null) : null),
  );
}

export async function listTeamRoles(): Promise<TeamRoleDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.teamRole.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: { name: "asc" },
  });
  return withUserNames(rows);
}

export async function getTeamRole(id: string): Promise<TeamRoleDTO | null> {
  const space = await getActiveSpaceId();
  const r = await prisma.teamRole.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!r) return null;
  const [dto] = await withUserNames([r]);
  return dto;
}

export async function createTeamRole(
  input: TeamRoleCreateInput,
): Promise<TeamRoleDTO> {
  const space = await getActiveSpaceId();
  const r = await prisma.teamRole.create({
    data: {
      tenantId: TENANT_ID,
      space,
      name: input.name,
      currentUserId: input.currentUserId ?? null,
    },
  });
  const [dto] = await withUserNames([r]);
  return dto;
}

export async function updateTeamRole(
  id: string,
  input: TeamRoleUpdateInput,
): Promise<TeamRoleDTO> {
  const existing = await getTeamRole(id);
  if (!existing) throw new NotFoundError("Função não encontrada");

  const r = await prisma.teamRole.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.currentUserId !== undefined
        ? { currentUserId: input.currentUserId || null }
        : {}),
    },
  });
  const [dto] = await withUserNames([r]);
  return dto;
}

export async function softDeleteTeamRole(id: string): Promise<void> {
  const existing = await getTeamRole(id);
  if (!existing) throw new NotFoundError("Função não encontrada");
  await prisma.teamRole.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
