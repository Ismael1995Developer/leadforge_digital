/**
 * Schemas Zod da área Projetos (MyFamily Fase C2).
 *
 * Só INTENÇÃO do usuário cruza a borda: nome, datas, horas escolhidas,
 * etapa que ele acredita ser a atual. Etapas, snapshots, garantia e
 * faturabilidade continuam decididos no backend.
 */

import type { ProjectComplexity, ProjectPlanStageCode } from "@prisma/client";
import { z } from "zod";
import { PROJECT_STAGE_FILTERS } from "./workspace";
import { TEMPLATE_TASK_LIMIT, TEMPLATE_TASK_MINUTES_MAX } from "./templates";

const STAGE_CODES = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
] as const satisfies readonly ProjectPlanStageCode[];

const COMPLEXITY_CODES = [
  "SIMPLE",
  "MEDIUM",
  "HIGH",
  "VERY_HIGH",
] as const satisfies readonly ProjectComplexity[];

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");

export const projectListQuerySchema = z.object({
  filtro: z.enum(PROJECT_STAGE_FILTERS).default("ALL"),
});

/**
 * Tarefa inicial do projeto (vinda do modelo e revisável antes de criar).
 * `stageCode` é enum: um code arbitrário nunca chega ao banco.
 */
export const projectTaskTemplateSchema = z
  .object({
    stageCode: z.enum(STAGE_CODES),
    title: z.string().trim().min(2, "Informe o título da tarefa").max(200),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(2000).optional(),
    ),
    // Minutos inteiros e sempre > 0. O TETO de verdade é o configurado
    // (`taskEstimateMaxMinutes`) e é checado no service — aqui só se barra o
    // absurdo.
    estimatedMinutes: z
      .number()
      .int("Informe a estimativa em minutos inteiros.")
      .min(1, "A estimativa da tarefa precisa ser maior que zero.")
      .max(TEMPLATE_TASK_MINUTES_MAX),
    requiredForStageCompletion: z.boolean(),
    /**
     * Complexidade de REFERÊNCIA da tarefa (override individual, ou a do
     * projeto). Só registra de onde veio a sugestão: quem decide o tempo é
     * `estimatedMinutes`.
     */
    complexity: z.preprocess(
      emptyToUndef,
      z.enum(COMPLEXITY_CODES).nullable().optional(),
    ),
  })
  .strict();

const templateTasksSchema = z
  .array(projectTaskTemplateSchema)
  .max(TEMPLATE_TASK_LIMIT, `No máximo ${TEMPLATE_TASK_LIMIT} tarefas.`);

const tierMinutes = z.preprocess(
  emptyToUndef,
  z
    .number()
    .int("Informe os tempos em minutos inteiros.")
    .min(1, "O tempo de cada complexidade precisa ser maior que zero.")
    .max(TEMPLATE_TASK_MINUTES_MAX)
    .nullable()
    .optional(),
);

/**
 * Item do MODELO: estimativa base mais o tempo de cada complexidade. A tabela
 * é a fonte da sugestão — nível em branco cai na estimativa base, e por isso
 * pelo menos um dos tempos precisa existir.
 */
export const projectTemplateItemSchema = z
  .object({
    stageCode: z.enum(STAGE_CODES),
    title: z.string().trim().min(2, "Informe o título da tarefa").max(200),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(2000).optional(),
    ),
    estimatedMinutes: z
      .number()
      .int("Informe a estimativa em minutos inteiros.")
      .min(0)
      .max(TEMPLATE_TASK_MINUTES_MAX),
    simpleEstimatedMinutes: tierMinutes,
    mediumEstimatedMinutes: tierMinutes,
    highEstimatedMinutes: tierMinutes,
    veryHighEstimatedMinutes: tierMinutes,
    requiredForStageCompletion: z.boolean(),
  })
  .strict()
  .refine(
    (v) =>
      v.estimatedMinutes > 0 ||
      [
        v.simpleEstimatedMinutes,
        v.mediumEstimatedMinutes,
        v.highEstimatedMinutes,
        v.veryHighEstimatedMinutes,
      ].some((m) => (m ?? 0) > 0),
    {
      message:
        "Informe ao menos um tempo: a estimativa padrão ou a de alguma complexidade.",
      path: ["estimatedMinutes"],
    },
  );

/** Criar/editar um modelo de projeto (admin). */
export const projectTemplateSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome do modelo").max(120),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(2000).optional(),
    ),
    complexity: z.preprocess(emptyToUndef, z.enum(COMPLEXITY_CODES).optional()),
    active: z.boolean().default(true),
    isDefault: z.boolean().default(false),
    tasks: z
      .array(projectTemplateItemSchema)
      .max(TEMPLATE_TASK_LIMIT, `No máximo ${TEMPLATE_TASK_LIMIT} tarefas.`)
      .default([]),
  })
  .strict();

export type ProjectTemplateBody = z.infer<typeof projectTemplateSchema>;

export const createProjectWorkspaceSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome do projeto").max(200),
    /** Cliente do projeto (Rodada 3) — opcional; revalidado no tenant/
     *  espaço no service. Ausente/vazio = projeto interno. */
    clientId: z.preprocess(
      emptyToUndef,
      z.string().trim().min(1).max(64).optional(),
    ),
    objective: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).optional(),
    ),
    problemStatement: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).optional(),
    ),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).optional(),
    ),
    scopeIn: z.preprocess(emptyToUndef, z.string().trim().max(8000).optional()),
    scopeOut: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).optional(),
    ),
    executionStrategy: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).optional(),
    ),
    initialEstimateMinutes: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000).optional(),
    ),
    complexity: z.preprocess(emptyToUndef, z.enum(COMPLEXITY_CODES).optional()),
    startDate: dateOnly,
    endDate: dateOnly,
    // Limite de planejamento é validado contra a configuração no service —
    // aqui só se barra o absurdo.
    planningMinutes: z.number().int().min(1).max(100_000),
    betaReserveMinutes: z.number().int().min(0).max(100_000),
    betaDays: z.preprocess(
      emptyToUndef,
      z.number().int().min(1).max(365).optional(),
    ),
    warrantyDays: z.preprocess(
      emptyToUndef,
      z.number().int().min(1).max(730).optional(),
    ),
    betaMonitoringFeeCents: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000_000).optional(),
    ),
    extendedWarrantyFeeCents: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000_000).optional(),
    ),
    betaActive: z.boolean().optional(),
    /** Projeto a partir de um chamado — revalidado no tenant/espaço. */
    ticketId: z.preprocess(
      emptyToUndef,
      z.string().trim().min(1).max(64).optional(),
    ),
    /** Modelo usado — revalidado no tenant/espaço; só referência histórica. */
    templateId: z.preprocess(
      emptyToUndef,
      z.string().trim().min(1).max(64).optional(),
    ),
    /** Tarefas já revisadas — opcional na abertura (BACKLOG). */
    tasks: templateTasksSchema.optional(),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, {
    message: "O prazo previsto não pode ser antes da data inicial.",
    path: ["endDate"],
  });

export type CreateProjectWorkspaceInput = z.infer<
  typeof createProjectWorkspaceSchema
>;

/**
 * "Avançar etapa": o cliente diz QUAL etapa ele viu como atual. Se outra
 * pessoa já avançou, o service recusa (etapa concluída ou fora de ordem) em
 * vez de avançar mais uma — duplo clique não pula duas etapas.
 */
export const advanceStageSchema = z
  .object({
    stageCode: z.enum(STAGE_CODES),
  })
  .strict();

/**
 * "Voltar etapa": etapa que o usuário viu como atual + justificativa. O
 * service valida de novo (vazio, só espaços) — a rota não é a única defesa.
 */
export const revertStageSchema = z
  .object({
    stageCode: z.enum(STAGE_CODES),
    reason: z
      .string()
      .trim()
      .min(3, "Informe a justificativa para voltar a etapa.")
      .max(1000),
  })
  .strict();

/** Cancelamento do projeto: motivo obrigatório (vai para a trilha). */
export const cancelProjectSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, "Informe o motivo do cancelamento.")
      .max(1000),
  })
  .strict();

/** Classificação manual de tarefa planejada: etapa e/ou obrigatoriedade. */
export const classifyProjectTaskSchema = z
  .object({
    projectPlanStageId: z.string().trim().min(1).max(64).nullable().optional(),
    requiredForStageCompletion: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.projectPlanStageId !== undefined ||
      v.requiredForStageCompletion !== undefined,
    { message: "Nada para alterar." },
  );

/** Vincular reunião existente ao projeto — só o id; escopo é do backend. */
export const linkMeetingSchema = z
  .object({
    meetingId: z.string().trim().min(1).max(64),
  })
  .strict();

/** Liberar/ocultar o projeto no portal público de chamados. */
export const ticketPortalVisibilitySchema = z
  .object({ visible: z.boolean() })
  .strict();

/** Trocar/remover o cliente do projeto (Rodada 3, §3). `clientId: null` =
 *  virar projeto interno — distinto de "campo não enviado" (teria de ser
 *  `.optional()`, mas aqui o campo é sempre obrigatório no body: PATCH
 *  nesta rota SEMPRE decide um valor, nunca "não mexe"). */
export const updateProjectPlanClientSchema = z
  .object({ clientId: z.string().trim().min(1).max(64).nullable() })
  .strict();

const RISK_LEVELS = [
  "LOW",
  "LOW_MEDIUM",
  "MEDIUM",
  "MEDIUM_HIGH",
  "HIGH",
] as const;

const DEPENDENCY_TYPES = [
  "TOOL",
  "ACCESS",
  "EXTERNAL_SERVICE",
  "PEOPLE",
  "INFRASTRUCTURE",
  "OTHER",
] as const;

/** PATCH definição / planejamento técnico (BACKLOG + PLANNING). */
export const updatePlanningDefinitionSchema = z
  .object({
    problemStatement: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    objective: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).nullable().optional(),
    ),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    scopeIn: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    scopeOut: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    executionStrategy: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    complexity: z.preprocess(
      emptyToUndef,
      z.enum(COMPLEXITY_CODES).nullable().optional(),
    ),
    qaPlan: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
    criticalPathSummary: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).nullable().optional(),
    ),
    betaActive: z.boolean().optional(),
    betaDays: z.preprocess(
      emptyToUndef,
      z.number().int().min(1).max(365).nullable().optional(),
    ),
    betaMonitoringFeeCents: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000_000).nullable().optional(),
    ),
    warrantyDays: z.preprocess(
      emptyToUndef,
      z.number().int().min(1).max(730).nullable().optional(),
    ),
    extendedWarrantyFeeCents: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000_000).nullable().optional(),
    ),
    initialEstimateMinutes: z.preprocess(
      emptyToUndef,
      z.number().int().min(0).max(100_000).nullable().optional(),
    ),
    projectConclusion: z.preprocess(
      emptyToUndef,
      z.string().trim().max(8000).nullable().optional(),
    ),
  })
  .strict();

export type UpdatePlanningDefinitionBody = z.infer<
  typeof updatePlanningDefinitionSchema
>;

export const createProjectRiskSchema = z
  .object({
    title: z.string().trim().min(2).max(500),
    probability: z.enum(RISK_LEVELS),
    impact: z.enum(RISK_LEVELS),
    mitigation: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).optional(),
    ),
    contingencyPlan: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).optional(),
    ),
  })
  .strict();

export const createProjectDependencySchema = z
  .object({
    type: z.enum(DEPENDENCY_TYPES).default("OTHER"),
    name: z.string().trim().min(1).max(200),
    description: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).optional(),
    ),
    critical: z.boolean().optional(),
  })
  .strict();

/**
 * "Enviar planejamento para aprovação": corpo vazio = envio ao Client.
 * `internalRelease: true` é a liberação de projeto INTERNO (sem Client) —
 * ação separada na tela, recusada pelo service se o projeto tiver Client.
 */
export const requestPlanningApprovalSchema = z
  .object({
    internalRelease: z.boolean().optional(),
  })
  .strict();
