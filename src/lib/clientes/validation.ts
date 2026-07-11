/**
 * Schemas de validação (Zod) do módulo de Clientes — fonte única de verdade
 * para a API e para o formulário (react-hook-form via zodResolver).
 * Campos vazios de formulário ("") são normalizados para `undefined`.
 */

import { z } from "zod";

/** "" / null / undefined → undefined; caso contrário mantém o valor. */
const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

/** Texto opcional (trim; "" vira undefined). */
const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optEmail = z.preprocess(
  emptyToUndef,
  z.string().trim().email("E-mail inválido").optional(),
);

/** Data opcional no formato YYYY-MM-DD (input type=date); "" vira undefined. */
const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

const clientObject = z.object({
  companyName: z.string().trim().min(2, "Informe o nome do negócio").max(180),
  contactName: optStr(180),
  whatsapp: optStr(40),
  email: optEmail,
  website: optStr(255),
  instagram: optStr(120),
  segment: optStr(120),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["LEAD", "NEGOTIATION", "ACTIVE", "PAUSED", "CANCELLED"]).optional(),
  ),
  // Usados no Gerador de Contrato (cabeçalho CONTRATANTE); opcionais porque
  // clientes antigos ainda não têm isso preenchido.
  personType: z.preprocess(
    emptyToUndef,
    z.enum(["PF", "PJ"]).optional(),
  ),
  cpfCnpj: optStr(20),
  startDate: optDate,
  notes: optStr(5000),
});

export const createClientSchema = clientObject;
export const updateClientSchema = clientObject.partial();

export type ClientCreateInput = z.infer<typeof createClientSchema>;
export type ClientUpdateInput = z.infer<typeof updateClientSchema>;
