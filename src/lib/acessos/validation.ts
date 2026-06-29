/**
 * Schemas Zod do Cofre de Acessos. Sem campo de senha — por design.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const accessObject = z.object({
  platform: z.string().trim().min(2, "Informe a plataforma").max(80),
  identifier: optStr(160),
  status: z.preprocess(
    emptyToUndef,
    z
      .enum(["PENDING", "REQUESTED", "RECEIVED", "ACTIVE", "REVOKED"])
      .optional(),
  ),
  holder: optStr(120),
  url: optStr(300),
  clientId: optStr(40),
  password: optStr(200),
  notes: optStr(2000),
});

export const createAccessSchema = accessObject;
export const updateAccessSchema = accessObject.partial();

export type AccessCreateInput = z.infer<typeof createAccessSchema>;
export type AccessUpdateInput = z.infer<typeof updateAccessSchema>;
