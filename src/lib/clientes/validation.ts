/**
 * Schemas de validação (Zod) do módulo de Clientes — fonte única de verdade
 * para a API e para o formulário (react-hook-form via zodResolver).
 * Campos vazios de formulário ("") são normalizados para `undefined`.
 */

import { z } from "zod";
import { isValidCpfCnpj } from "@/utils/documento";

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

/** Celular BR válido: 10 (fixo) ou 11 (celular) dígitos, com ou sem máscara.
 *  Exportado: reaproveitado por `clientes/qualification.ts` (PR 5) — nunca
 *  duplicar esta regra. */
export const isValidBrPhone = (v: string) => {
  const d = v.replace(/\D/g, "");
  return d.length === 10 || d.length === 11;
};

const clientObject = z.object({
  companyName: z.string().trim().min(2, "Informe o nome do negócio").max(180),
  contactName: optStr(180),
  // Obrigatório: usado no envio da cobrança e como sinal antifraude do
  // Mercado Pago (payer.phone — ver lib/pagamentos).
  whatsapp: z
    .string()
    .trim()
    .min(1, "Informe o celular")
    .max(40)
    .refine(isValidBrPhone, "Celular inválido"),
  email: optEmail,
  website: optStr(255),
  instagram: optStr(120),
  facebook: optStr(120),
  segment: optStr(120),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["LEAD", "NEGOTIATION", "ACTIVE", "PAUSED", "CANCELLED"]).optional(),
  ),
  // Obrigatórios: usados no Gerador de Contrato (cabeçalho CONTRATANTE) e,
  // principalmente, na Cobrança — o Mercado Pago recusa o Pix/boleto quando o
  // documento do pagador está ausente ou inválido (ver lib/pagamentos). Sem
  // isso obrigatório no cadastro, um CNPJ digitado errado só quebrava na hora
  // de cobrar o cliente, tarde demais pra corrigir.
  personType: z.enum(["PF", "PJ"], { error: "Selecione o tipo de pessoa" }),
  cpfCnpj: z.string().trim().min(1, "Informe o CPF/CNPJ").max(20),
  // Endereço — obrigatório pelo mesmo motivo (boleto exige; Pix/cartão usam
  // como sinal antifraude via shipment.address). Nomes em inglês pra reuso
  // direto em CreatePaymentInput.payerAddress.
  zipCode: z.string().trim().min(8, "Informe um CEP válido").max(12),
  streetName: z.string().trim().min(1, "Informe o endereço").max(200),
  streetNumber: z.string().trim().min(1, "Informe o número").max(20),
  complement: optStr(120),
  neighborhood: z.string().trim().min(1, "Informe o bairro").max(120),
  city: z.string().trim().min(1, "Informe a cidade").max(120),
  state: z.string().trim().length(2, "UF inválida"),
  startDate: optDate,
  notes: optStr(5000),
  strategic: z.boolean().optional(),
});

/** Valida que `cpfCnpj` bate com o dígito verificador esperado pro
 *  `personType` informado — mesma regra que o gateway de pagamento aplica
 *  (ver lib/pagamentos/mercadopago.ts normalizedIdentification). Só roda
 *  quando pelo menos um dos dois campos está no payload, pra não quebrar um
 *  PATCH parcial que não mexe neles. */
function withDocValidation<T extends z.ZodObject<z.ZodRawShape>>(schema: T) {
  return schema.superRefine((data, ctx) => {
    const cpfCnpj = (data as { cpfCnpj?: string }).cpfCnpj;
    const personType = (data as { personType?: "PF" | "PJ" }).personType;
    if (cpfCnpj === undefined && personType === undefined) return;
    if (!cpfCnpj || !isValidCpfCnpj(cpfCnpj, personType)) {
      ctx.addIssue({
        code: "custom",
        path: ["cpfCnpj"],
        message: personType === "PJ" ? "CNPJ inválido" : "CPF inválido",
      });
    }
  });
}

export const createClientSchema = withDocValidation(clientObject);
export const updateClientSchema = withDocValidation(clientObject.partial());

export type ClientCreateInput = z.infer<typeof createClientSchema>;
export type ClientUpdateInput = z.infer<typeof updateClientSchema>;
