/**
 * Validação de borda das metas (GOALS.2). Todo corpo é `.strict()`: campo
 * desconhecido — `tenantId`, `space`, `createdById`, `closedAt`,
 * `realizedAtClose`… — é recusado com 400, nunca ignorado em silêncio.
 * Tenant e espaço saem SEMPRE do servidor (`requireGoalsAdmin`).
 */

import { GoalMetric } from "@prisma/client";
import { z } from "zod";

export const GOAL_YEAR_MIN = 2000;
export const GOAL_YEAR_MAX = 2100;
/** Teto do `INTEGER` do Postgres (unidade-base: centavos, minutos, unidades). */
export const GOAL_TARGET_MAX = 2_147_483_647;
export const GOAL_REASON_MAX = 500;

const year = z
  .number({ error: "Ano precisa ser número." })
  .int("Ano inválido.")
  .min(GOAL_YEAR_MIN, "Ano inválido.")
  .max(GOAL_YEAR_MAX, "Ano inválido.");

const annualTarget = z
  .number({ error: "Meta precisa ser número." })
  .int(
    "A meta é um inteiro na unidade da métrica (centavos, minutos, unidades).",
  )
  .min(0, "A meta não pode ser negativa.")
  .max(GOAL_TARGET_MAX, "Meta grande demais.");

const version = z
  .number({ error: "Versão precisa ser número." })
  .int("Versão inválida.")
  .min(1, "Versão inválida.");

const reason = z
  .string({ error: "Motivo precisa ser texto." })
  .trim()
  .max(GOAL_REASON_MAX, `Motivo com no máximo ${GOAL_REASON_MAX} caracteres.`)
  // Vazio depois do trim = sem motivo. `optional` por fora mantém a chave
  // opcional no tipo de saída.
  .transform((value) => (value ? value : undefined))
  .optional();

/** `?escopo=empresa` (Feature-005): quem decide é `requireGoalsAdminFor`. */
const escopo = z.enum(["empresa"]).optional();

export const goalCreateSchema = z
  .object({
    year,
    metric: z.enum(GoalMetric, { error: "Métrica inválida." }),
    annualTarget,
    // Só UNIFORM até a sazonalidade manual (GOALS.9).
    distribution: z
      .literal("UNIFORM", {
        error: "Distribuição manual ainda não está disponível.",
      })
      .optional(),
    reason,
  })
  .strict();

/** Só a meta anual muda nesta etapa; ano, métrica e espaço nunca mudam. */
export const goalUpdateSchema = z
  .object({ version, annualTarget, reason })
  .strict();

export const goalArchiveSchema = z.object({ version, reason }).strict();

export const goalListQuerySchema = z
  .object({
    year: z.coerce
      .number()
      .int()
      .min(GOAL_YEAR_MIN)
      .max(GOAL_YEAR_MAX)
      .optional(),
    includeArchived: z.enum(["true", "false"]).optional(),
    escopo,
  })
  .strict();

/** Prévia do progresso: só o mês a ver; a métrica vem sempre da meta gravada. */
export const goalProgressQuerySchema = z
  .object({
    month: z.coerce.number().int().min(1).max(12).optional(),
    escopo,
  })
  .strict();

const activeFromMonth = z
  .number({ error: "Mês de início precisa ser número." })
  .int("Mês de início inválido.")
  .min(1, "Mês de início inválido.")
  .max(12, "Mês de início inválido.");

/** Config do ano operacional do espaço (início das metas). */
export const goalYearConfigSchema = z
  .object({
    year,
    activeFromMonth,
    reason,
  })
  .strict();

export const goalYearConfigQuerySchema = z
  .object({
    year: z.coerce
      .number()
      .int()
      .min(GOAL_YEAR_MIN)
      .max(GOAL_YEAR_MAX)
      .optional(),
    escopo,
  })
  .strict();

/** Visão anual com recorte opcional trimestre/quadrimestre. */
export const goalYearViewQuerySchema = z
  .object({
    period: z.enum(["year", "quarter", "quadrimester"]).optional(),
    index: z.coerce.number().int().min(1).max(4).optional(),
    escopo,
  })
  .strict()
  .superRefine((value, ctx) => {
    const period = value.period ?? "year";
    const index = value.index ?? 1;
    if (period === "year" && index !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "Visão anual só aceita index=1.",
        path: ["index"],
      });
    }
    if (period === "quarter" && (index < 1 || index > 4)) {
      ctx.addIssue({
        code: "custom",
        message: "Trimestre inválido (use 1 a 4).",
        path: ["index"],
      });
    }
    if (period === "quadrimester" && (index < 1 || index > 3)) {
      ctx.addIssue({
        code: "custom",
        message: "Quadrimestre inválido (use 1 a 3).",
        path: ["index"],
      });
    }
  });

export type GoalCreateInput = z.infer<typeof goalCreateSchema>;
export type GoalUpdateInput = z.infer<typeof goalUpdateSchema>;
export type GoalArchiveInput = z.infer<typeof goalArchiveSchema>;
export type GoalYearConfigInput = z.infer<typeof goalYearConfigSchema>;
