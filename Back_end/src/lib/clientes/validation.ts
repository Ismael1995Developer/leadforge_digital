/**
 * Schemas de validação (Zod) do módulo de Clientes — fonte única de verdade
 * para a API e para o formulário (react-hook-form via zodResolver).
 * Campos vazios de formulário ("") são normalizados para `undefined`.
 */

import { z } from "zod";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";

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

/**
 * Correção (2026-09-23, auditoria de obrigatoriedades do cadastro de
 * lead/cliente). Até aqui, `whatsapp`, `personType`, `cpfCnpj` e o
 * ENDEREÇO inteiro eram obrigatórios pra criar um Client — mesmo pra um
 * lead recém-chegado, sem negócio, sem proposta, só um nome e um contato.
 * Isso nunca bateu com o resto do sistema:
 *
 * - `Back_end/database/schema.prisma` já documentava `personType`/`cpfCnpj` como
 *   "opcionais porque clientes antigos ainda não têm isso preenchido" — o
 *   Zod é quem destoava, não o modelo;
 * - `clientes/qualification.ts` (o gate real de "pronto pra proposta") já
 *   diz explicitamente, no próprio cabeçalho: "Endereço fica de fora de
 *   propósito: hoje nada bloqueia proposta nem contrato por endereço
 *   faltando" — mas o formulário de cadastro travava a criação por CEP
 *   faltando, antes mesmo de existir uma proposta;
 * - `contratos/repository.ts` (`assertClientDataReadyForContract`) exige
 *   `personType`/`cpfCnpj` só na hora de GERAR O CONTRATO — nunca endereço;
 * - nenhum caller de `lib/pagamentos` hoje monta `payerAddress` a partir do
 *   Client (checado por auditoria de código: `cobranca/repository.ts` e
 *   `sitePackages/checkout.ts` só repassam os campos como sinal antifraude
 *   OPCIONAL, sempre com `?? null`) — a alegação "boleto exige endereço no
 *   cadastro" nunca esteve, de fato, conectada a nenhum fluxo ativo.
 *
 * **O que mudou:** `whatsapp`, `personType`, `cpfCnpj` e o bloco de endereço
 * viraram OPCIONAIS aqui. `companyName` continua o único campo realmente
 * obrigatório pra criar um cadastro — é a identidade mínima de qualquer
 * lead. **O que NÃO mudou:** o FORMATO de cada campo continua validado
 * sempre que ele é informado (celular válido, CPF/CNPJ com dígito
 * verificador certo via `withDocValidation`, CEP com 8+ dígitos, UF com 2
 * letras) — "cadastro parcial" nunca significa "cadastro com dado errado".
 * A obrigatoriedade de verdade passa a viver só onde o fluxo de fato precisa
 * dela: `qualification.ts` antes de gerar proposta, e
 * `assertClientDataReadyForContract` antes de gerar contrato.
 */
const clientObject = z.object({
  companyName: z.string().trim().min(2, "Informe o nome do negócio").max(180),
  contactName: optStr(180),
  // Não é mais obrigatório pra CRIAR o cadastro — só validado no formato
  // quando informado. Vira obrigatório em `qualification.ts` (gate de
  // proposta), que é onde o dado realmente precisa existir.
  whatsapp: z.preprocess(
    emptyToUndef,
    z
      .string()
      .trim()
      .max(40)
      .refine(isValidBrPhone, "Celular inválido")
      .optional(),
  ),
  email: optEmail,
  website: optStr(255),
  instagram: optStr(120),
  facebook: optStr(120),
  linkedin: optStr(255),
  googleBusinessProfile: optStr(500),
  segment: optStr(120),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["LEAD", "NEGOTIATION", "ACTIVE", "PAUSED", "CANCELLED"]).optional(),
  ),
  // Não são mais obrigatórios pra CRIAR o cadastro (ver o comentário acima
  // do objeto). Continuam validados em PAR e no FORMATO certo quando
  // qualquer um dos dois é informado — `withDocValidation`, abaixo,
  // inalterado. Tornam-se exigidos de fato em `qualification.ts` (proposta)
  // e `assertClientDataReadyForContract` (contrato).
  personType: z.preprocess(
    emptyToUndef,
    z.enum(["PF", "PJ"], { error: "Selecione o tipo de pessoa" }).optional(),
  ),
  cpfCnpj: optStr(20),
  // Endereço — não é mais obrigatório pra CRIAR o cadastro. Nenhum fluxo
  // ativo hoje bloqueia por endereço faltando (ver o comentário acima do
  // objeto); o campo existe pra quando alguém tiver o dado, não pra travar
  // quem ainda não tem. Formato continua validado quando informado.
  zipCode: z.preprocess(
    emptyToUndef,
    z.string().trim().min(8, "CEP inválido").max(12).optional(),
  ),
  streetName: optStr(200),
  streetNumber: optStr(20),
  complement: optStr(120),
  neighborhood: optStr(120),
  city: optStr(120),
  state: z.preprocess(
    emptyToUndef,
    z.string().trim().length(2, "UF inválida").optional(),
  ),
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
