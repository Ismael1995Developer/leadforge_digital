/**
 * Schemas Zod do módulo Ferramentas/Assinaturas.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const reqNum = z.preprocess((v) => {
  if (typeof v === "string") {
    return Number(v.replace(/\./g, "").replace(",", "."));
  }
  return v;
}, z.number().nonnegative("Informe um valor válido"));

const optDueDay = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}, z.number().int().min(1, "Dia 1–31").max(31, "Dia 1–31").optional());

const toolObject = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  category: optStr(80),
  cost: reqNum,
  cycle: z.preprocess(emptyToUndef, z.enum(["MONTHLY", "YEARLY"]).optional()),
  dueDay: optDueDay,
  clientId: optStr(40),
  creditCardId: optStr(40),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  notes: optStr(2000),
});

export const createToolSchema = toolObject;
export const updateToolSchema = toolObject.partial();

export type ToolCreateInput = z.infer<typeof createToolSchema>;
export type ToolUpdateInput = z.infer<typeof updateToolSchema>;
