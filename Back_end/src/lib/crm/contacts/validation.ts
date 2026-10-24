/**
 * Schemas Zod do módulo de Contatos do CRM — fonte única para API e formulário.
 * Mesmos helpers/convenções de lib/clientes/validation.ts.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optEmail = z.preprocess(
  emptyToUndef,
  z.string().trim().email("E-mail inválido").optional(),
);

/** Data opcional YYYY-MM-DD (input type=date); "" vira undefined. */
const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

/** Celular/fixo BR válido: 10 (fixo) ou 11 (celular) dígitos, com ou sem máscara. */
const isValidBrPhone = (v: string) => {
  const d = v.replace(/\D/g, "");
  return d.length === 10 || d.length === 11;
};

const optPhone = (label: string) =>
  z.preprocess(
    emptyToUndef,
    z
      .string()
      .trim()
      .max(40)
      .refine(isValidBrPhone, `${label} inválido`)
      .optional(),
  );

const contactObject = z.object({
  name: z.string().trim().min(2, "Informe o nome do contato").max(180),
  clientId: optStr(40),
  email: optEmail,
  phone: optPhone("Telefone"),
  phoneSecondary: optPhone("Telefone secundário"),
  whatsapp: optPhone("WhatsApp"),
  role: optStr(120),
  city: optStr(120),
  state: optStr(2),
  notes: optStr(5000),
  source: optStr(120),
  consentGiven: z.boolean().optional(),
  consentAt: optDate,
});

export const createCrmContactSchema = contactObject;
export const updateCrmContactSchema = contactObject.partial();

export type CrmContactCreateInput = z.infer<typeof createCrmContactSchema>;
export type CrmContactUpdateInput = z.infer<typeof updateCrmContactSchema>;
