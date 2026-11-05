/**
 * Schemas de validação (Zod) do módulo de Usuários — fonte única para API e form.
 */

import { z } from "zod";
import { MIN_PASSWORD_MESSAGE } from "@backend/lib/auth/password-policy";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { USER_EMAIL_NOTIFICATIONS } from "@backend/lib/notificacoes/email-permissions";
import { isValidIanaTimezone } from "./schedule";

const spaceEnum = z.enum(SPACE_IDS as unknown as [string, ...string[]]);

/** Lista FECHADA: chave fora do catálogo é recusada, nunca gravada. */
const emailNotificationEnum = z.enum(USER_EMAIL_NOTIFICATIONS);

const AI_NO_NOTIFICATIONS = "Usuário de IA não recebe notificação por e-mail.";

const hm = z.string().regex(/^\d{1,2}:\d{2}$/, "Horário inválido (use HH:MM)");

const breakSchema = z.object({
  start: hm,
  end: hm,
  label: z.string().trim().max(40).default("Intervalo"),
});

/** Faixa segura de meta semanal (Fase 9.2): 1h a 80h — em minutos. */
const MIN_WEEKLY_TARGET_MINUTES = 60;
const MAX_WEEKLY_TARGET_MINUTES = 80 * 60;

export const USER_KINDS = ["HUMAN", "AI"] as const;

const MIN_PASSWORD = MIN_PASSWORD_MESSAGE;

/**
 * Criação. `kind` só existe aqui: é definido na criação e nunca trocado
 * (`updateUserSchema` não o aceita). Conta de IA não tem senha — o acesso
 * dela é por chave de API — e nunca é administradora.
 */
export const createUserSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome").max(120),
    email: z.string().trim().email("E-mail inválido").max(180),
    kind: z.enum(USER_KINDS).default("HUMAN"),
    password: z.string().min(8, MIN_PASSWORD).max(200).optional(),
    role: z.enum(["admin", "colaborador"]),
    spaces: z.array(spaceEnum).default([]),
    whatsappSpaces: z.array(spaceEnum).default([]),
    emailNotifications: z.array(emailNotificationEnum).default([]),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "HUMAN" && !v.password) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: MIN_PASSWORD,
      });
    }
    if (v.kind === "AI" && v.password !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message:
          "Usuário de IA não tem senha: o acesso dele é por chave de API.",
      });
    }
    if (v.kind === "AI" && v.role === "admin") {
      ctx.addIssue({
        code: "custom",
        path: ["role"],
        message: "Usuário de IA não pode ser administrador.",
      });
    }
    if (v.kind === "AI" && v.emailNotifications.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["emailNotifications"],
        message: AI_NO_NOTIFICATIONS,
      });
    }
  });

/** Update: senha opcional (em branco mantém a atual); demais campos parciais. */
export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(180).optional(),
  password: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().min(8, MIN_PASSWORD).max(200).optional(),
  ),
  role: z.enum(["admin", "colaborador"]).optional(),
  spaces: z.array(spaceEnum).optional(),
  whatsappSpaces: z.array(spaceEnum).optional(),
  emailNotifications: z.array(emailNotificationEnum).optional(),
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

/** Validades oferecidas ao gerar a chave de API de um agente de IA. */
export const API_KEY_VALIDITY_DAYS = [30, 90, 365] as const;

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, "Dê um nome à chave.").max(60),
  /** Dias até expirar; `null` = sem validade (escolha explícita). */
  expiresInDays: z
    .union([z.literal(30), z.literal(90), z.literal(365), z.null()])
    .default(90),
});

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
