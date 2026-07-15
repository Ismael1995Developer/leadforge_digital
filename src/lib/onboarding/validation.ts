/**
 * Schema Zod do formulário de Onboarding — fonte única para API e UI.
 * O onboarding é um diagnóstico preso a um Cliente já existente (feito depois
 * que ele vira ativo) — não cria cliente nem negócio. As ~90 perguntas viajam
 * em `answers` como dicionário livre (mesmo raciocínio de Project.data) em vez
 * de um campo Zod por pergunta.
 */

import { z } from "zod";

/** Resposta de uma pergunta: texto livre ou lista (checkbox). */
const answerValue = z.union([
  z.string().trim().max(4000),
  z.array(z.string().trim().max(300)).max(80),
]);

const answersSchema = z.record(z.string(), answerValue).default({});

export const createOnboardingSchema = z.object({
  clientId: z.string().trim().min(1, "Cliente é obrigatório").max(60),
  answers: answersSchema,
});

export const updateOnboardingSchema = z.object({
  answers: answersSchema,
});

export type OnboardingCreateInput = z.infer<typeof createOnboardingSchema>;
export type OnboardingUpdateInput = z.infer<typeof updateOnboardingSchema>;
