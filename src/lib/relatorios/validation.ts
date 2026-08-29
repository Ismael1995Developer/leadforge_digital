/**
 * Schemas de validação (Zod) dos relatórios — parâmetros de query das rotas
 * `api/painel/relatorios/*`. Mesmo padrão de `lib/tarefas/validation.ts`
 * (enums duplicados do schema Prisma como tupla `as const` para `z.enum`).
 */

import { z } from "zod";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TASK_STATUS_VALUES = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "WAITING_CLIENT",
  "REVIEW",
  "DONE",
  "CANCELLED",
  "SOLAR_LEAD",
  "SOLAR_TECH_VISIT",
  "SOLAR_PROPOSAL",
  "SOLAR_NEGOTIATION",
  "SOLAR_CONTRACT",
  "SOLAR_PROJECT",
  "SOLAR_INSTALL",
  "SOLAR_DONE",
] as const;

const PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

const MEETING_STATUS_VALUES = ["IN_PROGRESS", "ENDED", "CANCELLED"] as const;

const paginationShape = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const tarefasReportQuerySchema = z.object({
  from: z.string().regex(DATE_RE, "Data inicial inválida"),
  to: z.string().regex(DATE_RE, "Data final inválida"),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  assigneeId: z.string().max(40).optional(),
  priority: z.enum(PRIORITY_VALUES).optional(),
  projectPlanId: z.string().max(40).optional(),
  ...paginationShape,
});

export const planejamentosReportQuerySchema = z.object({
  from: z.string().regex(DATE_RE, "Data inicial inválida").optional(),
  to: z.string().regex(DATE_RE, "Data final inválida").optional(),
  planId: z.string().max(40).optional(),
  ...paginationShape,
});

export const reunioesReportQuerySchema = z.object({
  from: z.string().regex(DATE_RE, "Data inicial inválida"),
  to: z.string().regex(DATE_RE, "Data final inválida"),
  status: z.enum(MEETING_STATUS_VALUES).optional(),
  responsavelId: z.string().max(40).optional(),
  ...paginationShape,
});
