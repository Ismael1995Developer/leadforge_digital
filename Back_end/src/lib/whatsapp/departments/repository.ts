/**
 * Repositório de departamentos/filas do WhatsApp (por espaço). Gerenciados no
 * painel (Configurações, admin). "Departamento" e "fila" são o mesmo conceito
 * — `slug` é o valor gravado em `WaInboxConversation.department` e no filtro
 * "fila" da lista de conversas, sem duplicar o campo.
 */

import { Prisma, type WaDepartment } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { resolveTenantIdForChannelAccount } from "@backend/lib/tenant/context";
import { normalizeDepartment } from "./slug";
import type { WaDepartmentDTO } from "./types";
import type {
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from "./validation";

function toDTO(d: WaDepartment): WaDepartmentDTO {
  return {
    id: d.id,
    space: d.space,
    name: d.name,
    slug: d.slug,
    description: d.description,
    color: d.color,
    icon: d.icon,
    order: d.order,
    active: d.active,
    isDefault: d.isDefault,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

export async function listDepartments(
  space: string,
  options?: { includeInactive?: boolean },
): Promise<WaDepartmentDTO[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const rows = await prisma.waDepartment.findMany({
    where: {
      tenantId,
      space,
      ...(options?.includeInactive ? {} : { active: true }),
    },
    orderBy: { order: "asc" },
  });
  return rows.map(toDTO);
}

/**
 * Departamento padrão para conversas novas: `isDefault` ativo, senão o
 * primeiro ativo por ordem, senão `null` (espaço ainda sem nenhum
 * departamento configurado — quem chama decide o fallback, ex.: "comercial").
 */
export async function getDefaultDepartment(
  space: string,
): Promise<WaDepartmentDTO | null> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const defaultRow = await prisma.waDepartment.findFirst({
    where: { tenantId, space, active: true, isDefault: true },
  });
  if (defaultRow) return toDTO(defaultRow);

  const firstActive = await prisma.waDepartment.findFirst({
    where: { tenantId, space, active: true },
    orderBy: { order: "asc" },
  });
  return firstActive ? toDTO(firstActive) : null;
}

async function unsetOtherDefaults(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  exceptId?: string,
): Promise<void> {
  await tx.waDepartment.updateMany({
    where: { tenantId, space, isDefault: true, id: { not: exceptId } },
    data: { isDefault: false },
  });
}

export async function createDepartment(
  space: string,
  input: Omit<CreateDepartmentInput, "space">,
): Promise<WaDepartmentDTO> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const slug = normalizeDepartment(input.name);

  try {
    return await prisma.$transaction(async (tx) => {
      if (input.isDefault) await unsetOtherDefaults(tx, tenantId, space);

      const order =
        input.order ??
        (await tx.waDepartment.count({ where: { tenantId, space } }));

      const created = await tx.waDepartment.create({
        data: {
          tenantId,
          space,
          name: input.name,
          slug,
          description: input.description ?? null,
          color: input.color ?? null,
          icon: input.icon ?? null,
          order,
          isDefault: input.isDefault ?? false,
        },
      });
      return toDTO(created);
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BadRequestError("Já existe um departamento com esse nome.");
    }
    throw err;
  }
}

async function findOwnedOrThrow(
  tenantId: string,
  space: string,
  id: string,
): Promise<WaDepartment> {
  const existing = await prisma.waDepartment.findFirst({
    where: { id, tenantId, space },
  });
  if (!existing) throw new NotFoundError("Departamento não encontrado.");
  return existing;
}

/**
 * `slug` nunca é alterado aqui — é o vínculo com `WaInboxConversation.department`
 * das conversas já existentes. Renomear o departamento não pode orfanizar
 * conversas que já usam o slug antigo.
 *
 * Único caminho de mutação depois da criação (`archiveDepartment` e
 * `reactivateDepartment` são atalhos por cima desta função) — mantém a
 * invariante "sempre existe no máximo um padrão, e arquivar o padrão promove
 * o próximo" válida não importa por onde a mudança chegue.
 */
export async function updateDepartment(
  space: string,
  id: string,
  input: UpdateDepartmentInput,
): Promise<WaDepartmentDTO> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const existing = await findOwnedOrThrow(tenantId, space, id);
  const deactivating = input.active === false && existing.active;

  const updated = await prisma.$transaction(async (tx) => {
    if (input.isDefault) await unsetOtherDefaults(tx, tenantId, space, id);

    const row = await tx.waDepartment.update({
      where: { id },
      data: {
        name: input.name ?? undefined,
        description:
          input.description === undefined ? undefined : input.description,
        color: input.color === undefined ? undefined : input.color,
        icon: input.icon === undefined ? undefined : input.icon,
        order: input.order ?? undefined,
        isDefault: input.isDefault ?? undefined,
        active: input.active ?? undefined,
        // Desativar sempre limpa o padrão — nunca fica um "padrão" inativo.
        ...(deactivating ? { isDefault: false } : {}),
      },
    });

    if (deactivating && existing.isDefault) {
      const next = await tx.waDepartment.findFirst({
        where: { tenantId, space, active: true, id: { not: id } },
        orderBy: { order: "asc" },
      });
      if (next) {
        await tx.waDepartment.update({
          where: { id: next.id },
          data: { isDefault: true },
        });
      }
    }

    return row;
  });
  return toDTO(updated);
}

/** Nunca apaga (preserva o histórico das conversas que já usam o slug). */
export async function archiveDepartment(
  space: string,
  id: string,
): Promise<WaDepartmentDTO> {
  return updateDepartment(space, id, { active: false });
}

export async function reactivateDepartment(
  space: string,
  id: string,
): Promise<WaDepartmentDTO> {
  return updateDepartment(space, id, { active: true });
}
