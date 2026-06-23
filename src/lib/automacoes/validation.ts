/**
 * Schemas Zod do módulo Automações.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const automationObject = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(180),
  description: optStr(2000),
  type: optStr(80),
  webhookUrl: z.preprocess(
    emptyToUndef,
    z.string().trim().url("URL inválida").max(500).optional(),
  ),
  n8nWorkflowId: optStr(80),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

export const createAutomationSchema = automationObject;
export const updateAutomationSchema = automationObject.partial();

export type AutomationCreateInput = z.infer<typeof createAutomationSchema>;
export type AutomationUpdateInput = z.infer<typeof updateAutomationSchema>;
