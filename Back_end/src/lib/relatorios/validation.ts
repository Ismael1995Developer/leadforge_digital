/**
 * Schemas de validação (Zod) dos relatórios — parâmetros de query das rotas
 * `api/painel/relatorios/*`. Mesmo padrão de `lib/tarefas/validation.ts`
 * (enums duplicados do schema Prisma como tupla `as const` para `z.enum`).
 */

import { z } from "zod";
import { MAX_REPORT_DAYS, periodDayCount } from "./period";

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
  projectPlanId: z.string().max(40).optional(),
  ...paginationShape,
});

// ---------------------------------------------------------------------------
// Fase C3 — filtros globais (período, colaborador, projeto) e exportação
// ---------------------------------------------------------------------------

export const REPORT_KINDS = [
  "executivo",
  "jornada",
  "tarefas",
  "projetos",
  "tickets",
  "reunioes",
] as const;

export type ReportKind = (typeof REPORT_KINDS)[number];

const reportFiltersShape = {
  from: z.string().regex(DATE_RE, "Data inicial inválida"),
  to: z.string().regex(DATE_RE, "Data final inválida"),
  userId: z.string().trim().max(40).optional(),
  projectPlanId: z.string().trim().max(40).optional(),
};

/** Período de no máximo um ano — o relatório agrega no banco, mas um teto
 *  explícito impede pedido arbitrário de "tudo desde sempre". */
function periodWithinLimit(
  v: { from: string; to: string },
  ctx: z.RefinementCtx,
) {
  if (periodDayCount(v.from, v.to) > MAX_REPORT_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["to"],
      message: "Período máximo de 1 ano.",
    });
  }
}

export const reportFiltersQuerySchema = z
  .object(reportFiltersShape)
  .superRefine(periodWithinLimit);

export const ticketsReportQuerySchema = z
  .object({
    ...reportFiltersShape,
    ...paginationShape,
    clientId: z.string().trim().max(40).optional(),
  })
  .superRefine(periodWithinLimit);

/** Seções do relatório de Help Desk (Tickets, 2E). */
export const HELPDESK_SECTIONS = [
  "geral",
  "sla",
  "financeiro",
  "encerramentos",
  "avaliacoes",
  "clientes",
  "responsaveis",
] as const;
export type HelpdeskSection = (typeof HELPDESK_SECTIONS)[number];

const helpdeskShape = {
  ...reportFiltersShape,
  clientId: z.string().trim().max(40).optional(),
  secao: z.enum(HELPDESK_SECTIONS),
};

export const helpdeskReportQuerySchema = z
  .object(helpdeskShape)
  .superRefine(periodWithinLimit);

export const helpdeskExportQuerySchema = z
  .object({ ...helpdeskShape, formato: z.enum(["csv", "xlsx"]).default("csv") })
  .superRefine(periodWithinLimit);

export const reportPdfQuerySchema = z
  .object({ ...reportFiltersShape, tipo: z.enum(REPORT_KINDS) })
  .superRefine(periodWithinLimit);

export const MAX_REPORT_RECIPIENTS = 10;

export const reportEmailBodySchema = z
  .object({
    ...reportFiltersShape,
    tipo: z.enum(REPORT_KINDS),
    recipients: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .max(180)
          .email("E-mail inválido")
          // Quebra de linha num destinatário é tentativa de injetar cabeçalho.
          .refine((v) => !/[\r\n,;<>]/.test(v), "E-mail inválido"),
      )
      .min(1, "Informe ao menos um destinatário.")
      .max(MAX_REPORT_RECIPIENTS, "No máximo 10 destinatários."),
    message: z.string().max(2000).optional(),
    attachPdf: z.boolean().default(true),
  })
  .strict()
  .superRefine(periodWithinLimit);
