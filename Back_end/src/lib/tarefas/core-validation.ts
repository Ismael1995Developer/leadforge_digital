/**
 * Entrada do núcleo de tarefa (Feature-017.4a). Estrita: campo que o núcleo
 * não trata (cliente, projeto, ticket, recorrência, cronômetro…) é recusado.
 */

import { z } from "zod";

const ID = z.string().trim().min(1).max(40);
const STATUS = z.enum([
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "WAITING_CLIENT",
  "REVIEW",
  "DONE",
  "CANCELLED",
]);

const checklist = z
  .array(
    z
      .object({
        id: z.string().trim().min(1).max(40),
        text: z.string().trim().min(1).max(300),
        done: z.boolean(),
      })
      .strict(),
  )
  .max(100);

export const coreTaskCreateSchema = z
  .object({
    title: z.string().trim().min(2, "Informe um título").max(200),
    description: z.string().trim().max(5000).nullable().optional(),
    status: STATUS.optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
    dueDate: z.string().datetime({ offset: true }).nullable().optional(),
    assigneeId: ID.nullable().optional(),
    contactId: ID.nullable().optional(),
    dealId: ID.nullable().optional(),
    checklist: checklist.optional(),
  })
  .strict();

export const coreTaskUpdateSchema = coreTaskCreateSchema
  .omit({ status: true })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" });

export const coreTaskMoveSchema = z
  .object({
    status: STATUS,
    position: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
