/**
 * Schemas de validação (Zod) do módulo de Tarefas — fonte única para API e form.
 */

import { z } from "zod";

/** Universo de status do Kanban (espelha o enum TaskStatus do schema). */
const TASK_STATUS_VALUES = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "WAITING_CLIENT",
  "REVIEW",
  "DONE",
  "CANCELLED",
  "SOLAR_LEAD",
  "SOLAR_TECH_VISIT",
  "SOLAR_PROPOSAL",
  "SOLAR_NEGOTIATION",
  "SOLAR_CONTRACT",
  "SOLAR_PROJECT",
  "SOLAR_INSTALL",
  "SOLAR_DONE",
] as const;

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/** Data opcional YYYY-MM-DD (input type=date); "" vira undefined. */
const optDateTime = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

const checklistItem = z.object({
  text: z.string().trim().min(1).max(280),
  done: z.boolean(),
  // Auditoria (Fase 11 — checklist): quem marcou como concluído e quando.
  // Preenchidos pelo cliente ao marcar o item (ver TarefaForm); undefined
  // é normalizado para null p/ o Prisma aceitar no Json.
  completedById: z.preprocess(
    emptyToUndef,
    z.string().max(40).optional().nullable(),
  ),
  completedByName: z.preprocess(
    emptyToUndef,
    z.string().max(180).optional().nullable(),
  ),
  completedAt: z.preprocess(
    emptyToUndef,
    z.string().datetime().optional().nullable(),
  ),
});

const TASK_TYPE_VALUES = [
  "TASK",
  "CALL",
  "MEETING",
  "FOLLOW_UP",
  "SEND_PROPOSAL",
  "SEND_MESSAGE",
  "VISIT",
  "REMINDER",
  "OTHER",
] as const;

const FOLLOW_UP_RESULT_VALUES = [
  "RESPONDEU",
  "PEDIU_RETORNO_DEPOIS",
  "SEM_RESPOSTA",
  "NUMERO_INVALIDO",
  "SEM_INTERESSE",
  "EM_ANALISE",
  "PROPOSTA_ENVIADA",
  "REUNIAO_MARCADA",
] as const;

const TASK_RECURRENCE_VALUES = [
  "DAILY",
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
] as const;

const taskObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(255),
  description: optStr(5000),
  clientId: optStr(40),
  dealId: optStr(40),
  contactId: optStr(40),
  assigneeId: optStr(40),
  status: z.preprocess(emptyToUndef, z.enum(TASK_STATUS_VALUES).optional()),
  priority: z.preprocess(
    emptyToUndef,
    z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  ),
  type: z.preprocess(emptyToUndef, z.enum(TASK_TYPE_VALUES).optional()),
  dueDate: optDateTime,
  nextAction: optStr(280),
  nextActionAt: optDateTime,
  checklist: z.array(checklistItem).optional(),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(20, "No máximo 20 etiquetas")
    .optional(),
  estimatedMinutes: z
    .number()
    .int()
    .nonnegative()
    .max(100000)
    .optional()
    .nullable(),
  // ---- CRM Fase 4: resultado, follow-up e recorrência (§9-10) ----
  outcome: optStr(2000),
  followUpResult: z.preprocess(
    emptyToUndef,
    z.enum(FOLLOW_UP_RESULT_VALUES).optional().nullable(),
  ),
  recurrence: z.preprocess(
    emptyToUndef,
    z.enum(TASK_RECURRENCE_VALUES).optional().nullable(),
  ),
  remindBeforeMinutes: z
    .number()
    .int()
    .nonnegative()
    .max(43200)
    .optional()
    .nullable(),
  // ---- Fase 10: ativação automática + responsável por função (§17-19) ----
  teamRoleId: optStr(40),
  dependsOnId: optStr(40),
  slaHours: z.number().int().nonnegative().max(8760).optional().nullable(),
  approvalType: z.preprocess(
    emptyToUndef,
    z.enum(["NONE", "INTERNAL", "CLIENT"]).optional(),
  ),
});

export const createTaskSchema = taskObject;
export const updateTaskSchema = taskObject.partial();

/** Mover card no Kanban: troca de coluna + posição (drag-and-drop). */
export const moveTaskSchema = z.object({
  status: z.enum(TASK_STATUS_VALUES),
  position: z.number().int().nonnegative(),
});

/** Concluir uma atividade de follow-up: resultado obrigatório + próximo contato opcional (CRM Fase 4, §10). */
export const completeFollowUpSchema = z.object({
  result: z.enum(FOLLOW_UP_RESULT_VALUES),
  nextFollowUpAt: optDateTime,
  nextFollowUpNote: optStr(280),
});

/**
 * Registrar tempo executado (cronômetro): soma atomicamente ao total e grava
 * uma sessão detalhada (com executor e intervalo) para a análise de Jornada.
 */
export const addTimeSchema = z.object({
  addSeconds: z.number().int().positive().max(86400),
  executor: z.enum(["HUMAN", "AI", "SYSTEM", "MONITORING"]).optional(),
  startedAt: z.preprocess(emptyToUndef, z.string().datetime().optional()),
  endedAt: z.preprocess(emptyToUndef, z.string().datetime().optional()),
  autoStopped: z.boolean().optional(),
  note: optStr(280),
});

/** Start do cronômetro (Fase 8.2) — só o executor vem do client; startedAt é
 *  sempre o relógio do servidor, nunca aceito daqui. */
export const startTimerSchema = z.object({
  executor: z.enum(["HUMAN", "AI", "SYSTEM", "MONITORING"]).optional(),
});

/** Reasons pré-definidos para corrigir uma sessão (cronômetro esquecido etc.). */
export const SESSION_EDIT_REASONS = [
  "Esqueci de fechar o cronômetro",
  "Ajuste de ponto",
  "Correção de horário",
  "Pausa não registrada",
  "Outro",
] as const;

/** Editar uma sessão da jornada: novo intervalo + motivo obrigatório. */
export const editTimeEntrySchema = z
  .object({
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime(),
    reason: z.string().trim().min(2, "Informe o motivo do ajuste").max(280),
  })
  .refine((d) => new Date(d.endedAt) > new Date(d.startedAt), {
    message: "O fim precisa ser depois do início.",
    path: ["endedAt"],
  })
  .refine(
    (d) =>
      (new Date(d.endedAt).getTime() - new Date(d.startedAt).getTime()) /
        1000 <=
      86400,
    { message: "A sessão não pode passar de 24h.", path: ["endedAt"] },
  );

export type TaskCreateInput = z.infer<typeof createTaskSchema>;
export type TaskUpdateInput = z.infer<typeof updateTaskSchema>;
export type TaskMoveInput = z.infer<typeof moveTaskSchema>;
export type AddTimeInput = z.infer<typeof addTimeSchema>;
export type EditTimeEntryInput = z.infer<typeof editTimeEntrySchema>;
export type CompleteFollowUpInput = z.infer<typeof completeFollowUpSchema>;
