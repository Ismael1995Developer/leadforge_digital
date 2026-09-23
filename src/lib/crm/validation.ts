/**
 * Schemas Zod do módulo CRM — fonte única para API e formulário.
 */

import { z } from "zod";

const DEAL_STAGE_VALUES = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
] as const;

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

const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const DEAL_TEMPERATURE_VALUES = ["COLD", "WARM", "HOT"] as const;

const optProbability = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
  z.number().int().min(0).max(100).optional().nullable(),
);

const dealObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: optStr(40),
  contactId: optStr(40),
  assigneeId: optStr(40),
  // Legado: aceito por compatibilidade (ex.: lib/propostas/repository.ts cria
  // Deal informando só `stage`) — o repositório resolve pipelineId/stageId a
  // partir dele quando pipelineId/stageId não vêm explícitos. Novo formulário
  // já manda stageId direto.
  stage: z.preprocess(emptyToUndef, z.enum(DEAL_STAGE_VALUES).optional()),
  pipelineId: optStr(40),
  stageId: optStr(40),
  temperature: z.preprocess(
    emptyToUndef,
    z.enum(DEAL_TEMPERATURE_VALUES).optional().nullable(),
  ),
  probability: optProbability,
  estimatedValue: optNum,
  budgetMonthly: optNum,
  source: optStr(120),
  interest: optStr(200),
  nextAction: optStr(280),
  nextActionAt: optDate,
  lossReason: optStr(280),
  lossReasonId: optStr(40),
  objectionId: optStr(40),
  tagNames: z
    .array(z.string().trim().min(1).max(40))
    .max(20, "No máximo 20 tags")
    .optional(),
});

export const createDealSchema = dealObject.extend({
  /**
   * WhatsApp do contato, sem `contactId` pré-escolhido — dispara a
   * vinculação automática negócio↔contato (`findOrCreateContactIdentity`).
   * Só tem efeito quando `contactId` NÃO vem no mesmo payload: quem já
   * escolheu um contato existente (fluxo manual da tela) continua
   * funcionando exatamente como antes, sem passar por aqui.
   *
   * Não entra em `updateDeal` de propósito — a vinculação automática é só
   * na CRIAÇÃO; um `PATCH` que precise trocar o contato usa `contactId`
   * como já fazia.
   */
  contactWhatsapp: optStr(40),
  /** Nome do contato — só usado se `findOrCreateContactIdentity` precisar
   *  CRIAR um contato novo (nunca sobrescreve nome já cadastrado). */
  contactName: optStr(180),
});
export const updateDealSchema = dealObject.partial();

export const moveDealSchema = z.object({
  stageId: z.string().min(1),
  position: z.number().int().nonnegative(),
});

/** PR 8 (item 6) — ação dedicada "Marcar como perdido": motivo sempre
 *  obrigatório aqui (nunca opcional como em `dealObject.lossReasonId`,
 *  onde é um PATCH genérico que não necessariamente está encerrando o
 *  negócio). */
export const markDealLostSchema = z.object({
  lossReasonId: z.string().min(1, "Informe o motivo da perda"),
});

export type DealCreateInput = z.infer<typeof createDealSchema>;
export type DealUpdateInput = z.infer<typeof updateDealSchema>;
export type DealMoveInput = z.infer<typeof moveDealSchema>;
export type MarkDealLostInput = z.infer<typeof markDealLostSchema>;
