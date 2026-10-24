import { z } from "zod";
import { contentQuotasSchema } from "./validation";

const shortText = (max = 200) => z.string().trim().max(max);

export const manualQuotasSchema = contentQuotasSchema.extend({
  /** true quando o usuário ajustou o que veio do contrato (ou preencheu manualmente do zero). */
  manuallyAdjusted: z.boolean().default(false),
});

export const manualPeriodoSchema = z
  .object({
    year: z.number().int().min(2020).max(2100),
    month: z.number().int().min(1).max(12),
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
    channels: z.array(shortText(40)).min(1, "Selecione ao menos um canal."),
    timezone: shortText(60).min(1, "Fuso horário obrigatório."),
    weeklyFrequency: z.number().int().min(0).max(30).optional(),
  })
  .refine((data) => data.periodStart <= data.periodEnd, {
    message: "A data final precisa ser depois da data inicial.",
    path: ["periodEnd"],
  });

export const manualObjetivosPilaresSchema = z
  .object({
    objectives: z.array(shortText()).min(1, "Selecione ao menos um objetivo."),
    primaryObjective: shortText().min(1, "Defina o objetivo principal."),
    pillars: z
      .array(
        z.object({
          pillar: shortText(60).min(1),
          percentage: z.number().min(0).max(100),
        }),
      )
      .min(1, "Selecione ao menos um pilar.")
      .refine(
        (dist) =>
          Math.abs(dist.reduce((sum, d) => sum + d.percentage, 0) - 100) <=
          0.01,
        { message: "A soma dos percentuais precisa ser 100%." },
      ),
  })
  .refine((data) => data.objectives.includes(data.primaryObjective), {
    message:
      "O objetivo principal precisa estar entre os objetivos selecionados.",
    path: ["primaryObjective"],
  });

export const themeInputSchema = z.object({
  id: z.string().min(1),
  text: shortText(300).min(1, "Tema não pode ficar vazio."),
  pillar: shortText(60).optional(),
  format: z
    .enum(["POST_FEED", "CARROSSEL", "REELS", "STORY", "any"])
    .optional(),
  relatedProduct: shortText(300).optional(),
  mandatory: z.boolean().default(false),
  maxUses: z.number().int().min(1).max(99).optional(),
});

export const manualTemasSchema = z.object({
  themes: z.array(themeInputSchema).default([]),
});

const seasonalSelectionSchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  nome: shortText(120),
  action: z.enum(["nao_usar", "post", "reel", "story", "sequencia_combinada"]),
});

export const manualDatasSazonaisSchema = z.object({
  selections: z.array(seasonalSelectionSchema).default([]),
  countsTowardQuota: z.boolean().default(true),
});

export const manualDistribuicaoSchema = z.object({
  preferredWeekdays: z.array(z.number().int().min(0).max(6)).default([]),
  avoidedWeekdays: z.array(z.number().int().min(0).max(6)).default([]),
  preferredTimes: z
    .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido"))
    .default([]),
  maxPerDay: z.number().int().min(1).max(10).default(1),
  minIntervalPostsDays: z.number().int().min(0).max(31).default(1),
  minIntervalReelsDays: z.number().int().min(0).max(31).default(2),
  allowStoryWithPost: z.boolean().default(true),
  allowReelWithPost: z.boolean().default(true),
  evenDistribution: z.boolean().default(true),
  allowWeekends: z.boolean().default(false),
  approvalLeadDays: z.number().int().min(0).max(30).optional(),
  productionLeadDays: z.number().int().min(0).max(30).optional(),
  blockedDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"))
    .default([]),
  reservedDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"))
    .default([]),
});

export const manualWizardAnswersSchema = z.object({
  periodo: manualPeriodoSchema,
  quotas: manualQuotasSchema,
  objetivosPilares: manualObjetivosPilaresSchema,
  temas: manualTemasSchema,
  datasSazonais: manualDatasSazonaisSchema,
  distribuicao: manualDistribuicaoSchema,
});

export type ManualQuotasInput = z.infer<typeof manualQuotasSchema>;
export type ManualPeriodoInput = z.infer<typeof manualPeriodoSchema>;
export type ManualObjetivosPilaresInput = z.infer<
  typeof manualObjetivosPilaresSchema
>;
export type ThemeInputPayload = z.infer<typeof themeInputSchema>;
export type ManualTemasInput = z.infer<typeof manualTemasSchema>;
export type ManualDatasSazonaisInput = z.infer<
  typeof manualDatasSazonaisSchema
>;
export type ManualDistribuicaoInput = z.infer<typeof manualDistribuicaoSchema>;
export type ManualWizardAnswersInput = z.infer<
  typeof manualWizardAnswersSchema
>;
