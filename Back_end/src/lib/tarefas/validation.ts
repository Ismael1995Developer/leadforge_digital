/**
 * Schemas de validação (Zod) do módulo de Tarefas — fonte única para API e form.
 */

import { z } from "zod";
import { DEPARTAMENTOS } from "@backend/lib/vinculos/types";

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

/** Espelha o enum TaskStageOutcome do schema (Rodada 3). */
const TASK_STAGE_OUTCOME_VALUES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CHANGES_REQUESTED",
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

/**
 * Prazo (`dueDate`) — aceita data pura (YYYY-MM-DD, uso geral, sempre
 * meia-noite) OU data+hora ISO completa (Fase 9: recorrência precisa do
 * horário aplicável — o form combina data+hora em uma string só antes de
 * enviar, mesmo padrão de `toIso` em LancarHorasModal). `dueDate` sozinho
 * continua funcionando exatamente como antes pra qualquer tarefa não
 * recorrente — só amplia o formato aceito, não troca o campo.
 */
const optDueDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?Z?)?$/,
      "Data inválida",
    )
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

/** Vocabulário fixo do tipo de trabalho (Fase 8.4 — espelha o enum TaskCategory). */
const TASK_CATEGORY_VALUES = [
  "COMERCIAL",
  "DESENVOLVIMENTO",
  "AUTOMACAO",
  "SOCIAL_MEDIA",
  "DESIGN",
  "TRAFEGO_PAGO",
  "ATENDIMENTO",
  "FINANCEIRO",
  "ADMINISTRATIVO",
  "REUNIAO",
  "SUPORTE",
] as const;

/** "Contexto da tarefa" (PR12 — espelha o enum TaskWorkContext). */
const TASK_WORK_CONTEXT_VALUES = [
  "INTERNAL",
  "COMMERCIAL",
  "CLIENT_OPERATIONAL",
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
  dueDate: optDueDate,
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
  /** Caminho crítico do planejamento técnico (Task de projeto). */
  isCritical: z.boolean().optional(),
  // ---- CRM Fase 4: resultado, follow-up e recorrência (§9-10) ----
  outcome: optStr(2000),
  // Parecer da execução (Task↔Ticket). Obrigatório no backend só na
  // transição para DONE quando há ticketId — ver updateTask/moveTask.
  completionReport: optStr(4000),
  // Veredito estruturado da fase (Rodada 3) — distinto de `outcome` (texto
  // livre). Aceito aqui em qualquer etapa; a restrição por etapa (só QA/
  // Beta, cada um com subconjunto próprio) é semântica — não dá pra validar
  // sem saber o `projectPlanStageCode` da Task, que o Zod não tem acesso.
  // Autoridade real: `validateStageOutcome` (lib/planejamentos/stages.ts),
  // chamado dentro de createTask/updateTask.
  stageOutcome: z.preprocess(
    emptyToUndef,
    z.enum(TASK_STAGE_OUTCOME_VALUES).optional().nullable(),
  ),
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
  // ---- Fase 8.4: Tarefa como unidade operacional ----
  category: z.preprocess(
    emptyToUndef,
    z.enum(TASK_CATEGORY_VALUES).optional().nullable(),
  ),
  // Controlado pelo mesmo catálogo de UserSpaceRole.departamentos — não é
  // texto livre.
  departamento: z.preprocess(
    emptyToUndef,
    z
      .enum(DEPARTAMENTOS as unknown as [string, ...string[]])
      .optional()
      .nullable(),
  ),
  projectName: optStr(120),
  // ---- PR12: Task operacional exige Client ----
  // Opcional aqui de propósito — a exigência (space com
  // requireClientForOperationalTasks + criação interativa) é reforçada na
  // rota (`POST /api/painel/tarefas`), nunca no schema compartilhado: vários
  // chamadores internos (Meeting, recorrência) não passam por essa rota e
  // não devem ser bloqueados por um campo Zod obrigatório aqui.
  workContext: z.preprocess(
    emptyToUndef,
    z.enum(TASK_WORK_CONTEXT_VALUES).optional().nullable(),
  ),
});

// `projectPlanId` só existe no schema de CRIAÇÃO, nunca no de atualização —
// vincular uma tarefa NOVA a um ProjectPlan existente é o que este ciclo
// pede; re-vincular uma tarefa JÁ existente a outro plano teria implicações
// de progresso/horas em dois planos ao mesmo tempo que não foram pedidas
// aqui, então nem entra no schema (Zod descarta silenciosamente um campo
// não declarado — updateTaskSchema continua sem aceitar isso).
// `projectName` correspondente é sempre DERIVADO de `ProjectPlan.name` no
// backend quando `projectPlanId` é informado — ver resolveProjectPlanLink em
// lib/tarefas/repository.ts; o valor deste campo no body é ignorado nesse
// caso, nunca usado como fonte de verdade.
export const createTaskSchema = taskObject.extend({
  projectPlanId: optStr(40),
  // Etapa do projeto (área Projetos, MyFamily C2) — só junto de
  // `projectPlanId`, e validada no backend como etapa DESSE projeto.
  projectPlanStageId: optStr(40),
  // Fase C2.2: tarefa obrigatória para concluir a etapa. Só vale junto de
  // `projectPlanStageId` — o backend grava false em qualquer outro caso.
  requiredForStageCompletion: z.boolean().optional(),
  // Rodada 4: reteste explícito — só na CRIAÇÃO (nunca no update: a cadeia
  // de tentativas é imutável). Elegibilidade, projeto/etapa e unicidade do
  // reteste vigente são checados no backend (`assertRetestAllowed`).
  retestOfTaskId: optStr(40),
});
export const updateTaskSchema = taskObject.partial().extend({
  // PR12: distingue "campo não enviado" (chave ausente = mantém o valor
  // atual) de "quero remover o vínculo" (string vazia = limpa a coluna).
  // `optStr`/`emptyToUndef` (usado pelo `clientId` de `taskObject` acima)
  // trata os dois casos como iguais — sem esta exceção, nenhuma edição
  // jamais conseguia limpar um `clientId` já setado, porque o formulário
  // sempre reenvia o valor ATUAL do campo (inclusive `""` quando "Sem
  // cliente" já está selecionado), nunca omite a chave. Só `clientId`:
  // os demais campos com o mesmo padrão (`dealId`/`assigneeId`/...) não
  // têm nenhuma regra de negócio hoje que dependa de removê-los via PATCH
  // — fora de escopo generalizar aqui.
  clientId: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().trim().max(40).optional().nullable(),
  ),
});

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

/**
 * Lançamento manual de horas HUMAN (Fase 8.6) — endpoint específico
 * (`POST /tarefas/[id]/tempo/manual`). Client nunca envia seconds/regular/
 * overtime/space — tudo isso é calculado/resolvido no backend
 * (`createManualTimeEntry`). `performedById` só tem efeito quando quem chama
 * tem permissão pra lançar hora de terceiro (checado no repositório, não
 * aqui — Zod só valida FORMATO, não autorização).
 */
export const manualTimeEntrySchema = z
  .object({
    performedById: optStr(40),
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime(),
    justification: z.string().trim().min(3, "Informe a justificativa").max(500),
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
    { message: "O lançamento não pode passar de 24h.", path: ["endedAt"] },
  );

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
export type ManualTimeEntryInput = z.infer<typeof manualTimeEntrySchema>;
export type EditTimeEntryInput = z.infer<typeof editTimeEntrySchema>;
export type CompleteFollowUpInput = z.infer<typeof completeFollowUpSchema>;
