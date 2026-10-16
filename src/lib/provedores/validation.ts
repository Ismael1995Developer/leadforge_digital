/**
 * Entrada da operação manual de providers (PR 5A.6).
 *
 * `.strict()` recusa qualquer campo fora da lista — em especial `tenantId`,
 * `space`, `status`, `kind`, `platform`, `clientId`, `executionMode`: tenant e
 * espaço vêm da sessão e o resto, do banco. Só o que o operador de fato sabe
 * entra: quando fez (`appliedAt`), a observação e — somente num PROVISION —
 * o id da conta que ele criou no provider (`externalRef`).
 */

import { z } from "zod";
import { IntegrationPlatform } from "@prisma/client";

export const PROVIDER_NOTE_MAX_LENGTH = 500;
export const PROVIDER_EXTERNAL_REF_MAX_LENGTH = 120;

/** Folga para relógio do navegador adiantado; o valor gravado nunca passa de agora. */
export const PROVIDER_APPLIED_AT_SKEW_MS = 2 * 60 * 1000;

/** Marco mais antigo aceito: antes disso é digitação errada, não ação real. */
export const PROVIDER_APPLIED_AT_FLOOR = new Date("2020-01-01T00:00:00.000Z");

/**
 * Formato mínimo de qualquer id de conta digitado à mão: identificador sem
 * espaço, barra, `?`, `#` ou `@`. O `pattern` do registry só APERTA isso.
 */
export const PROVIDER_EXTERNAL_REF_BASE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** Texto simples: sem tags, sem caracteres de controle, espaços aparados. */
export function sanitizeProviderNote(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

const noteField = z
  .string()
  .max(PROVIDER_NOTE_MAX_LENGTH * 2)
  .nullish()
  .transform((value) => {
    const clean = value ? sanitizeProviderNote(value) : "";
    return clean.length > 0 ? clean : null;
  })
  .refine(
    (value) => value === null || value.length <= PROVIDER_NOTE_MAX_LENGTH,
    {
      message: `A observação aceita até ${PROVIDER_NOTE_MAX_LENGTH} caracteres.`,
    },
  );

const externalRefField = z
  .string()
  .trim()
  .min(1)
  .max(PROVIDER_EXTERNAL_REF_MAX_LENGTH)
  .regex(PROVIDER_EXTERNAL_REF_BASE, "Id da conta com formato inválido.")
  .optional();

const appliedAtField = z.string().datetime({ offset: true }).optional();

export const confirmProviderOperationSchema = z
  .object({
    appliedAt: appliedAtField,
    note: noteField,
    externalRef: externalRefField,
  })
  .strict();

export type ConfirmProviderOperationInput = z.infer<
  typeof confirmProviderOperationSchema
>;

export const resolveProviderOperationSchema = z
  .object({
    /** O operador foi ver no provider: o resultado incerto foi aplicado ou não. */
    resolution: z.enum(["APPLIED", "NOT_APPLIED"]),
    appliedAt: appliedAtField,
    note: noteField,
    externalRef: externalRefField,
  })
  .strict();

export type ResolveProviderOperationInput = z.infer<
  typeof resolveProviderOperationSchema
>;

const PLATFORMS = Object.values(IntegrationPlatform) as [
  IntegrationPlatform,
  ...IntegrationPlatform[],
];

export const listProviderOperationsQuerySchema = z.object({
  view: z.enum(["pending", "history"]).default("pending"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  platform: z.enum(PLATFORMS).optional(),
});
