/**
 * Schema Zod do formulário de Onboarding — fonte única para API e UI.
 * As ~90 perguntas variáveis (ver questions.ts) viajam em `answers` como um
 * dicionário livre (mesmo raciocínio de Project.data) em vez de um campo Zod
 * por pergunta — evita reescrever a validação a cada pergunta nova/editada.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const optEmail = z.preprocess(
  emptyToUndef,
  z
    .string()
    .trim()
    .refine((v) => EMAIL_RE.test(v), "E-mail inválido")
    .optional(),
);

/** Resposta de uma pergunta: texto livre ou lista (checkbox). */
const answerValue = z.union([
  z.string().trim().max(4000),
  z.array(z.string().trim().max(300)).max(80),
]);

export const createOnboardingSchema = z.object({
  companyName: z.string().trim().min(2, "Informe o nome da empresa").max(180),
  contactName: optStr(180),
  whatsapp: optStr(40),
  email: optEmail,
  website: optStr(255),
  instagram: optStr(120),
  facebook: optStr(255),
  linkedin: optStr(255),
  segment: optStr(120),
  // Vincula a um Client já existente (buscado via /api/painel/clientes) em
  // vez de criar um novo — ver createOnboarding.
  clientId: optStr(60),
  answers: z.record(z.string(), answerValue).default({}),
});

export type OnboardingCreateInput = z.infer<typeof createOnboardingSchema>;
