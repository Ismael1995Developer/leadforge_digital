/**
 * Schemas Zod do módulo Contratos.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const reqDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data de início");

// Sem BIWEEKLY — nunca é uma vigência válida de contrato.
const durationEnum = z.enum(["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"]);

const contractObject = z.object({
  proposalId: z.string().min(1, "Selecione uma proposta aceita"),
  templateId: z.preprocess(emptyToUndef, z.string().optional()),
  duration: durationEnum,
  startDate: reqDate,
  autoRenew: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional().default(true),
  ),
  content: optStr(50000),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["DRAFT", "SENT", "SIGNED", "CANCELLED"]).optional(),
  ),
  // Reajuste opcional aplicado a cada renovação automática (Fase 9 — §16).
  renewalAdjustmentPct: z.preprocess((v) => {
    if (v === "" || v == null) return undefined;
    if (typeof v === "string")
      return Number(v.replace(/\./g, "").replace(",", "."));
    return v;
  }, z.number().optional()),
});

export const createContractSchema = contractObject.omit({ content: true });
export const updateContractSchema = contractObject
  .omit({ proposalId: true, templateId: true })
  .partial();

export type ContractCreateInput = z.infer<typeof createContractSchema>;
export type ContractUpdateInput = z.infer<typeof updateContractSchema>;
