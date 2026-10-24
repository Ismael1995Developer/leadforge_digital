/**
 * Schemas de validação (Zod) do módulo de Reuniões — fonte única para API e UI.
 */

import { z } from "zod";
import { SPACE_IDS } from "@backend/lib/spaces/config";

const spaceEnum = z.enum(SPACE_IDS as unknown as [string, ...string[]]);

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

const priorityEnum = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
const complexityEnum = z.enum(["SIMPLE", "MEDIUM", "HIGH", "VERY_HIGH"]);

/** Iniciar uma reunião: template + título + contexto comercial opcional
 *  (Client/Deal, PR10) — resolvido/validado no servidor, nunca aceito por
 *  combinação bruta (ver `resolveMeetingContext` em repository.ts). */
export const startMeetingSchema = z.object({
  templateRef: z.string().trim().min(1).max(80),
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: z.preprocess(emptyToUndef, z.string().trim().max(40).optional()),
  dealId: z.preprocess(emptyToUndef, z.string().trim().max(40).optional()),
});

const answerSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().max(200),
  value: z.string().max(5000),
});

const itemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(500),
  note: z.string().max(1000).optional(),
  done: z.boolean(),
});

/** Autosave da sala: respostas / itens / notas (todos opcionais). */
export const updateMeetingSchema = z.object({
  answers: z.array(answerSchema).max(50).optional(),
  items: z.array(itemSchema).max(200).optional(),
  notes: z.preprocess(emptyToUndef, z.string().max(5000).optional()),
});

const specSchema = z.object({
  itemId: z.string().trim().min(1).max(80),
  mode: z.enum(["own", "group", "ignore"]),
  dueDate: optDate,
  priority: z.preprocess(emptyToUndef, priorityEnum.optional()),
  title: z.preprocess(emptyToUndef, z.string().trim().max(200).optional()),
  assigneeId: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
  note: z.preprocess(emptyToUndef, z.string().trim().max(1000).optional()),
  includeInProjectPlan: z.boolean().optional(),
});

const projectPlanSpecSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  // Sugestão sem IA — só pré-preenche no client (lib/planejamentos/
  // complexity.ts). Backend valida de novo aqui, nunca confia no minutos
  // calculado só pelo client.
  complexity: z.preprocess(emptyToUndef, complexityEnum.optional()),
  plannedEstimatedMinutes: z
    .number()
    .int()
    .nonnegative()
    .max(100000)
    .optional(),
});

/** Encerrar a reunião: o que fazer com cada item + tarefa agrupada opcional +
 *  plano de projeto opcional (Evolução MyFamily). */
export const endMeetingSchema = z
  .object({
    specs: z.array(specSchema).max(200),
    groupTitle: z.preprocess(
      emptyToUndef,
      z.string().trim().max(200).optional(),
    ),
    groupDueDate: optDate,
    groupPriority: z.preprocess(emptyToUndef, priorityEnum.optional()),
    groupAssigneeId: z.preprocess(
      emptyToUndef,
      z.string().trim().max(80).optional(),
    ),
    actionMode: z.enum(["tasks", "project", "both"]).optional(),
    projectPlan: projectPlanSpecSchema.optional(),
  })
  .refine(
    (v) =>
      v.actionMode !== "project" && v.actionMode !== "both"
        ? true
        : Boolean(v.projectPlan),
    {
      message: "Informe nome e período do plano de projeto.",
      path: ["projectPlan"],
    },
  )
  .refine(
    (v) => !v.projectPlan || v.projectPlan.endDate >= v.projectPlan.startDate,
    {
      message: "O término não pode ser antes do início.",
      path: ["projectPlan", "endDate"],
    },
  );

const questionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  type: z.enum(["text", "textarea", "select"]),
  options: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  hint: z.string().trim().max(200).optional(),
  required: z.boolean().optional(),
});

const templateItemSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

/** CRUD de template customizado. */
export const templateSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(120),
  description: z.preprocess(
    emptyToUndef,
    z.string().trim().max(400).optional(),
  ),
  /** null/undefined = disponível em todos os espaços. */
  space: z.preprocess(emptyToUndef, spaceEnum.optional().nullable()),
  questions: z.array(questionSchema).max(50),
  defaultItems: z.array(templateItemSchema).max(100),
  builtinSlug: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
});

export type StartMeetingInput = z.infer<typeof startMeetingSchema>;
export type UpdateMeetingInput = z.infer<typeof updateMeetingSchema>;
export type EndMeetingInput = z.infer<typeof endMeetingSchema>;
export type TemplateInput = z.infer<typeof templateSchema>;
