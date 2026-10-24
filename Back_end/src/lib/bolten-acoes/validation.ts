/**
 * Entrada da confirmação manual das ações Bolten (PR 4B.2).
 *
 * Só `appliedAt` e `note` entram. `.strict()` recusa qualquer outro campo —
 * em especial `tenantId`, `space`, `status` ou `clientId`: tenant e espaço
 * vêm da sessão e o resto, do banco.
 */

import { z } from "zod";

export const BOLTEN_NOTE_MAX_LENGTH = 500;

/** Folga para relógio do navegador adiantado; o valor gravado nunca passa de agora. */
export const BOLTEN_APPLIED_AT_SKEW_MS = 2 * 60 * 1000;

/** Marco mais antigo aceito: antes disso é digitação errada, não ação real. */
export const BOLTEN_APPLIED_AT_FLOOR = new Date("2020-01-01T00:00:00.000Z");

/** Texto simples: sem tags, sem caracteres de controle, espaços aparados. */
export function sanitizeBoltenNote(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

export const confirmBoltenActionSchema = z
  .object({
    /** ISO 8601 com fuso. Ausente = agora. */
    appliedAt: z.string().datetime({ offset: true }).optional(),
    note: z
      .string()
      .max(BOLTEN_NOTE_MAX_LENGTH * 2)
      .nullish()
      .transform((value) => {
        const clean = value ? sanitizeBoltenNote(value) : "";
        return clean.length > 0 ? clean : null;
      })
      .refine(
        (value) => value === null || value.length <= BOLTEN_NOTE_MAX_LENGTH,
        {
          message: `A observação aceita até ${BOLTEN_NOTE_MAX_LENGTH} caracteres.`,
        },
      ),
  })
  .strict();

export type ConfirmBoltenActionInput = z.infer<
  typeof confirmBoltenActionSchema
>;

export const listBoltenActionsQuerySchema = z.object({
  view: z.enum(["pending", "history"]).default("pending"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
