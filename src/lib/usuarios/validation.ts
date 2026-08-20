/**
 * Schemas de validação (Zod) do módulo de Usuários — fonte única para API e form.
 */

import { z } from "zod";
import { SPACE_IDS } from "@/lib/spaces/config";
import { isValidIanaTimezone } from "./schedule";

const spaceEnum = z.enum(SPACE_IDS as unknown as [string, ...string[]]);

const hm = z.string().regex(/^\d{1,2}:\d{2}$/, "Horário inválido (use HH:MM)");

const breakSchema = z.object({
  start: hm,
  end: hm,
  label: z.string().trim().max(40).default("Intervalo"),
});

/** Faixa segura de meta semanal (Fase 9.2): 1h a 80h — em minutos. */
const MIN_WEEKLY_TARGET_MINUTES = 60;
const MAX_WEEKLY_TARGET_MINUTES = 80 * 60;

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  email: z.string().trim().email("E-mail inválido").max(180),
  password: z.string().min(6, "Senha de no mínimo 6 caracteres").max(200),
  role: z.enum(["admin", "colaborador"]),
  spaces: z.array(spaceEnum).default([]),
  whatsappSpaces: z.array(spaceEnum).default([]),
  active: z.boolean().default(true),
});

/** Update: senha opcional (em branco mantém a atual); demais campos parciais. */
export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(180).optional(),
  password: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().min(6, "Senha de no mínimo 6 caracteres").max(200).optional(),
  ),
  role: z.enum(["admin", "colaborador"]).optional(),
  spaces: z.array(spaceEnum).optional(),
  whatsappSpaces: z.array(spaceEnum).optional(),
  active: z.boolean().optional(),
});

export const scheduleSchema = z.object({
  workDays: z.array(z.number().int().min(0).max(6)).max(7),
  workStart: hm,
  workEnd: hm,
  breaks: z.array(breakSchema).max(10).default([]),
  // Opcional (sem UI própria ainda) — o repositório preserva o valor já
  // salvo quando omitido, em vez de resetar pro default a cada save de
  // outro campo.
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine(
      isValidIanaTimezone,
      "Fuso horário inválido (use um IANA, ex.: America/Sao_Paulo)",
    )
    .optional(),
  autoPause: z.boolean().default(true),
  autoCloseAtEnd: z.boolean().default(true),
  // Fase 9.2 — carga semanal (20h/40h/44h/50h/personalizado). Sempre
  // presente no payload do HorarioModal: número (inteiro, 1h–80h em
  // minutos) ou `null` explícito pra "sem meta" (campo vazio na UI limpa a
  // meta, nunca preserva um valor antigo por omissão).
  weeklyTargetMinutes: z
    .number()
    .int("Meta semanal deve ser um número inteiro de minutos")
    .min(MIN_WEEKLY_TARGET_MINUTES, "Meta semanal mínima é 1h/semana")
    .max(MAX_WEEKLY_TARGET_MINUTES, "Meta semanal máxima é 80h/semana")
    .nullable(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ScheduleInput = z.infer<typeof scheduleSchema>;
