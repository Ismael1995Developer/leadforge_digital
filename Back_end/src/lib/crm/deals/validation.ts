/**
 * Entrada do núcleo de negócio (Feature-017.3c-2). Estrita: campo que o
 * núcleo não trata (catálogo, pacote, proposta, cliente da agência…) é
 * recusado, não ignorado.
 */

import { z } from "zod";

const ID = z.string().trim().min(1).max(40);
const TEXTO = z.string().trim().max(500);

export const coreDealCreateSchema = z
  .object({
    title: z.string().trim().min(2, "Informe um título").max(160),
    pipelineId: ID.optional(),
    stageId: ID.optional(),
    contactId: ID.nullable().optional(),
    assigneeId: ID.nullable().optional(),
    estimatedValue: z.number().min(0).max(99_999_999).nullable().optional(),
    nextAction: TEXTO.nullable().optional(),
    nextActionAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict();

export const coreDealUpdateSchema = coreDealCreateSchema
  .omit({ pipelineId: true, stageId: true })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" });

export const coreDealMoveSchema = z
  .object({
    stageId: ID,
    position: z.number().int().min(0).max(100_000).optional(),
    lossReason: z.string().trim().max(300).nullable().optional(),
  })
  .strict();
