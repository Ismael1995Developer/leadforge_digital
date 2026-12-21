/**
 * Feature-077 — dados cadastrais do titular que entrou no teste do LegisPro
 * pelo Google. O cadastro social (Feature-076.5) cria a conta só com o nome
 * e o e-mail do provedor; nome completo, CPF/CNPJ, telefone, data de
 * nascimento e endereço são pedidos depois: no popup do LegisPro (2 dias
 * antes do fim do teste) e, obrigatoriamente, no checkout antes de pagar.
 *
 * Módulo PURO (sem Prisma): lista de campos obrigatórios, o que falta e o
 * corpo aceito nas bordas. A gravação está em `registration-data-repository`.
 */

import { z } from "zod";

/** Campos exigidos antes de pagar, na ordem em que a tela os mostra. */
export const REGISTRATION_REQUIRED_FIELDS = [
  "contactName",
  "personType",
  "cpfCnpj",
  "phone",
  "birthDate",
  "zipCode",
  "streetName",
  "streetNumber",
  "neighborhood",
  "city",
  "state",
] as const;

export type RegistrationField = (typeof REGISTRATION_REQUIRED_FIELDS)[number];

export const REGISTRATION_PENDING_CODE = "DADOS_CADASTRAIS_PENDENTES";

/** Só o que importa para saber o que falta (rascunho + `User.birthDate`). */
export interface RegistrationSnapshot {
  contactName: string | null;
  personType: string | null;
  cpfCnpj: string | null;
  phone: string | null;
  zipCode: string | null;
  streetName: string | null;
  streetNumber: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  birthDate: Date | null;
}

/** Campos obrigatórios vazios. Sem rascunho, todos faltam (menos a data, se houver). */
export function registrationMissingFields(
  draft: Omit<RegistrationSnapshot, "birthDate"> | null,
  birthDate: Date | null,
): RegistrationField[] {
  return REGISTRATION_REQUIRED_FIELDS.filter((field) => {
    if (field === "birthDate") return birthDate === null;
    const value = draft?.[field];
    return typeof value !== "string" || value.trim() === "";
  });
}

/**
 * A coleta é exigida só da conta criada pelo Google (`signupVia`): o
 * cadastro com senha já pede tudo no formulário e segue como sempre.
 */
export function registrationDataRequired(
  signupVia: string | null | undefined,
): boolean {
  return signupVia === "google";
}

/**
 * Corpo do PUT (rota de máquina do LegisPro e rota do checkout). Todos os
 * campos são opcionais: o que não vier fica como está gravado. As regras de
 * conteúdo são as do cadastro (`signupContactSchema`), aplicadas ao conjunto
 * final no repositório; aqui só tamanho e forma.
 */
export const registrationDataBodySchema = z
  .object({
    contactName: z.string().max(120).optional(),
    personType: z.enum(["PF", "PJ"]).optional(),
    cpfCnpj: z.string().max(18).optional(),
    phone: z.string().max(20).optional(),
    birthDate: z.string().max(10).optional(),
    zipCode: z.string().max(9).optional(),
    streetName: z.string().max(120).optional(),
    streetNumber: z.string().max(20).optional(),
    complement: z.string().max(80).optional(),
    neighborhood: z.string().max(80).optional(),
    city: z.string().max(80).optional(),
    state: z.string().max(2).optional(),
  })
  .strict();

export type RegistrationDataBody = z.infer<typeof registrationDataBodySchema>;

/** Recusa do pagamento enquanto falta dado obrigatório (HTTP 409). */
export class RegistrationDataPendingError extends Error {
  readonly status = 409;
  readonly code = REGISTRATION_PENDING_CODE;
  readonly missingFields: RegistrationField[];

  constructor(missingFields: RegistrationField[]) {
    super("Complete seus dados para concluir a assinatura.");
    this.name = "RegistrationDataPendingError";
    this.missingFields = missingFields;
  }
}
