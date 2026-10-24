/**
 * Metas comerciais (CRM Fase 5) — receita e/ou negócios ganhos por período
 * ("YYYY-MM"), do time inteiro (assigneeId nulo) ou de um vendedor.
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import type { Prisma, SalesGoal } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optMoney = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional().nullable());

const optInt = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
  z.number().int().nonnegative("Valor inválido").optional().nullable(),
);

export const salesGoalSchema = z
  .object({
    period: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Período inválido (use AAAA-MM)"),
    assigneeId: z.preprocess(
      emptyToUndef,
      z.string().max(40).optional().nullable(),
    ),
    targetRevenue: optMoney,
    targetDeals: optInt,
  })
  .refine((d) => d.targetRevenue != null || d.targetDeals != null, {
    message: "Informe uma meta de receita ou de negócios ganhos.",
    path: ["targetRevenue"],
  });

export type SalesGoalInput = z.infer<typeof salesGoalSchema>;

export interface SalesGoalDTO {
  id: string;
  period: string;
  assigneeId: string | null;
  assigneeName: string | null;
  targetRevenue: number | null;
  targetDeals: number | null;
  createdAt: string;
  updatedAt: string;
}

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

async function attachAssigneeNames(
  rows: { assigneeId: string | null }[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      rows.map((r) => r.assigneeId).filter((v): v is string => Boolean(v)),
    ),
  ];
  if (ids.length === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

function toDTO(row: SalesGoal, nameById: Map<string, string>): SalesGoalDTO {
  return {
    id: row.id,
    period: row.period,
    assigneeId: row.assigneeId,
    assigneeName: row.assigneeId
      ? (nameById.get(row.assigneeId) ?? null)
      : null,
    targetRevenue: dec(row.targetRevenue),
    targetDeals: row.targetDeals,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listSalesGoals(period: string): Promise<SalesGoalDTO[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const rows = await prisma.salesGoal.findMany({
    where: { tenantId, space, period },
    orderBy: { createdAt: "asc" },
  });
  const nameById = await attachAssigneeNames(rows);
  return rows.map((r) => toDTO(r, nameById));
}

/**
 * Cria ou atualiza a meta do período. Upsert manual (não `prisma.upsert`):
 * o índice único trata `assigneeId` nulo como distinto entre linhas (regra
 * do Postgres para NULL em índice único), então duas metas "time inteiro"
 * do mesmo período não colidiriam sozinhas — aqui garantimos 1 por período.
 */
export async function upsertSalesGoal(
  input: SalesGoalInput,
  userId?: string,
): Promise<SalesGoalDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const assigneeId = input.assigneeId ?? null;
  const data = {
    targetRevenue: input.targetRevenue ?? null,
    targetDeals: input.targetDeals ?? null,
  };
  const existing = await prisma.salesGoal.findFirst({
    where: { tenantId, space, period: input.period, assigneeId },
  });
  const row = existing
    ? await prisma.salesGoal.update({ where: { id: existing.id }, data })
    : await prisma.salesGoal.create({
        data: {
          tenantId,
          space,
          period: input.period,
          assigneeId,
          ...data,
          createdById: userId ?? null,
        },
      });
  const nameById = await attachAssigneeNames([row]);
  return toDTO(row, nameById);
}

export async function deleteSalesGoal(id: string): Promise<void> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const existing = await prisma.salesGoal.findFirst({
    where: { id, tenantId, space },
  });
  if (!existing) throw new NotFoundError("Meta não encontrada");
  await prisma.salesGoal.delete({ where: { id } });
}
