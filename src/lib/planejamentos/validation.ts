/**
 * Schemas Zod da área Projetos (MyFamily Fase C2).
 *
 * Só INTENÇÃO do usuário cruza a borda: nome, datas, horas escolhidas,
 * etapa que ele acredita ser a atual. Etapas, snapshots, garantia e
 * faturabilidade continuam decididos no backend.
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import { z } from "zod";
import { PROJECT_STAGE_FILTERS } from "./workspace";

const STAGE_CODES = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
] as const satisfies readonly ProjectPlanStageCode[];

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");

export const projectListQuerySchema = z.object({
  filtro: z.enum(PROJECT_STAGE_FILTERS).default("ALL"),
});

export const createProjectWorkspaceSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome do projeto").max(200),
    objective: z.preprocess(
      emptyToUndef,
      z.string().trim().max(4000).optional(),
    ),
    complexity: z.preprocess(
      emptyToUndef,
      z.enum(["SIMPLE", "MEDIUM", "HIGH", "VERY_HIGH"]).optional(),
    ),
    startDate: dateOnly,
    endDate: dateOnly,
    // Limite de planejamento é validado contra a configuração no service —
    // aqui só se barra o absurdo.
    planningMinutes: z.number().int().min(1).max(100_000),
    betaReserveMinutes: z.number().int().min(0).max(100_000),
    /** Projeto a partir de um chamado — revalidado no tenant/espaço. */
    ticketId: z.preprocess(
      emptyToUndef,
      z.string().trim().min(1).max(64).optional(),
    ),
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
