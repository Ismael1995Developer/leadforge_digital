/**
 * Schemas Zod do módulo Propostas.
 */

import { z } from "zod";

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
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const proposalObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: optStr(40),
  serviceIds: z.array(z.string().min(1)).optional(),
  comboIds: z.array(z.string().min(1)).optional(),
  discount: optNum,
  validUntil: optDate,
  notes: optStr(5000),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED"]).optional(),
  ),
});

export const createProposalSchema = proposalObject;
export const updateProposalSchema = proposalObject.partial();

export type ProposalCreateInput = z.infer<typeof createProposalSchema>;
export type ProposalUpdateInput = z.infer<typeof updateProposalSchema>;
