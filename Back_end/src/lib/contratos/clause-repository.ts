/**
 * LeadForge Contratos — Fase 8: biblioteca de cláusulas reutilizáveis (§15).
 * Vínculo com serviços é gerenciado a partir da cláusula (setClauseServices)
 * — a tela de gestão fica em Configurações, não no ServicoForm.
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import type { ContractClause } from "@prisma/client";
import type { ContractClauseDTO } from "./clause-types";
import type { ClauseCreateInput, ClauseUpdateInput } from "./clause-validation";
import type { ServiceClauseAttachment } from "./composicao";

const TENANT_ID = "leadforge";

type ClauseWithServices = ContractClause & {
  services: { serviceId: string }[];
};

function toDTO(c: ClauseWithServices): ContractClauseDTO {
  const { services, ...rest } = c;
  return {
    ...rest,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    serviceIds: services.map((s) => s.serviceId),
  };
}

const includeServices = {
  services: { select: { serviceId: true } },
} satisfies import("@prisma/client").Prisma.ContractClauseInclude;

export async function listClauses(): Promise<ContractClauseDTO[]> {
  const rows = await prisma.contractClause.findMany({
    where: { tenantId: TENANT_ID, deletedAt: null },
    orderBy: { title: "asc" },
    include: includeServices,
  });
  return rows.map(toDTO);
}

export async function getClause(id: string): Promise<ContractClauseDTO | null> {
  const c = await prisma.contractClause.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    include: includeServices,
  });
  return c ? toDTO(c) : null;
}

/** Substitui os vínculos da cláusula pelos serviços informados (delete+recria — baixa cardinalidade, sem necessidade de diff). */
export async function setClauseServices(
  clauseId: string,
  serviceIds: string[],
): Promise<void> {
  await prisma.$transaction([
    prisma.serviceContractClause.deleteMany({ where: { clauseId } }),
    ...(serviceIds.length
      ? [
          prisma.serviceContractClause.createMany({
            data: serviceIds.map((serviceId, i) => ({
              serviceId,
              clauseId,
              order: i,
            })),
          }),
        ]
      : []),
  ]);
}

export async function createClause(
  input: ClauseCreateInput,
): Promise<ContractClauseDTO> {
  const c = await prisma.contractClause.create({
    data: { tenantId: TENANT_ID, title: input.title, content: input.content },
  });
  if (input.serviceIds.length) await setClauseServices(c.id, input.serviceIds);
  return (await getClause(c.id))!;
}

export async function updateClause(
  id: string,
  input: ClauseUpdateInput,
): Promise<ContractClauseDTO> {
  const existing = await getClause(id);
  if (!existing) throw new NotFoundError("Cláusula não encontrada");

  await prisma.contractClause.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
    },
  });
  if (input.serviceIds !== undefined) {
    await setClauseServices(id, input.serviceIds);
  }
  return (await getClause(id))!;
}

export async function softDeleteClause(id: string): Promise<void> {
  const existing = await getClause(id);
  if (!existing) throw new NotFoundError("Cláusula não encontrada");
  await prisma.contractClause.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/**
 * Cláusulas atribuídas a QUALQUER um dos serviços informados (pode conter
 * a mesma cláusula repetida se ela estiver em 2+ serviços da mesma
 * proposta) — dedupe/ordenação final fica com `dedupeAndOrderClauses`
 * (composicao.ts). Usada por contratos/repository.ts ao compor o contrato.
 */
export async function listClausesForServices(
  serviceIds: string[],
): Promise<ServiceClauseAttachment[]> {
  if (!serviceIds.length) return [];
  const rows = await prisma.serviceContractClause.findMany({
    where: { serviceId: { in: serviceIds }, clause: { deletedAt: null } },
    include: { clause: { select: { id: true, title: true, content: true } } },
    orderBy: { order: "asc" },
  });
  return rows.map((r) => ({
    clauseId: r.clause.id,
    title: r.clause.title,
    content: r.clause.content,
    order: r.order,
  }));
}
