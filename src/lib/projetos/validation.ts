/**
 * Schemas de validação (Zod) do módulo de Projetos — fonte única p/ API e form.
 */

import { z } from "zod";
import { SERVICE_TYPES, CONCESSIONARIAS } from "./config";

const SERVICE_TYPE_IDS = SERVICE_TYPES.map((s) => s.id) as [
  string,
  ...string[],
];
const CONCESSIONARIA_SIGLAS = CONCESSIONARIAS.map((c) => c.sigla);

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

const concessionaria = z.preprocess(
  emptyToUndef,
  z
    .string()
    .refine((v) => CONCESSIONARIA_SIGLAS.includes(v), "Concessionária inválida")
    .optional(),
);

/** Valor escalar de campo. */
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/**
 * Campos dinâmicos do serviço. Aceita valores escalares e também objetos
 * aninhados (1 nível) — usados para namespacing dos documentos por
 * concessionária, ex.: data["anexo_e"] = { codigoUC, ... }.
 */
const dynamicData = z.record(
  z.string(),
  z.union([scalar, z.record(z.string(), scalar)]),
);

const projectObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(255),
  serviceType: z.enum(SERVICE_TYPE_IDS),
  concessionaria,
  uf: z.preprocess(emptyToUndef, z.enum(["RS", "SC", "SP"]).optional()),
  clientId: optStr(40),
  // code NÃO é aceito do cliente — sempre gerado no servidor (ver
  // nextProjectCode em repository.ts), com o prefixo do tipo de serviço.
  stage: optStr(60),
  priority: z.preprocess(
    emptyToUndef,
    z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  ),
  dueDate: optDate,
  data: dynamicData.optional(),
});

export const createProjectSchema = projectObject;
export const updateProjectSchema = projectObject.partial();

/** Mover card no Kanban: troca de etapa + posição (drag-and-drop). */
export const moveProjectSchema = z.object({
  stage: z.string().trim().min(1).max(60),
  position: z.number().int().nonnegative(),
  /** Motivo, quando a etapa de destino é "Reprovado/Correção". */
  reworkReason: optStr(500),
});

export type ProjectCreateInput = z.infer<typeof createProjectSchema>;
export type ProjectUpdateInput = z.infer<typeof updateProjectSchema>;
export type ProjectMoveInput = z.infer<typeof moveProjectSchema>;
