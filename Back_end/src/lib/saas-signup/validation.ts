import { z } from "zod";

import { isValidUf } from "@backend/lib/prospect/scrape/br-locations";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";

import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@backend/lib/auth/password-policy";

import { resolveSignupProduct } from "./products";
import { SIGNUP_PRIVACY_VERSION, SIGNUP_TERMS_VERSION } from "./terms";

const digits = (value: string) => value.replace(/\D/g, "");

/** Dados cadastrais do titular (Feature-026.2). */
const signupContactSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(5, "Informe o nome completo.")
      .max(120)
      .refine((value) => value.split(/\s+/).length >= 2, {
        message: "Informe nome e sobrenome.",
      }),
    personType: z.enum(["PF", "PJ"], { message: "Informe PF ou PJ." }),
    cpfCnpj: z.string().trim().min(11, "Informe o CPF ou CNPJ.").max(18),
    phone: z
      .string()
      .trim()
      .max(20)
      .refine((value) => [10, 11].includes(digits(value).length), {
        message: "Informe o telefone com DDD.",
      }),
    zipCode: z
      .string()
      .trim()
      .refine((value) => digits(value).length === 8, {
        message: "Informe um CEP válido.",
      }),
    streetName: z.string().trim().min(2, "Informe a rua.").max(120),
    streetNumber: z.string().trim().min(1, "Informe o número.").max(20),
    complement: z.string().trim().max(80).optional(),
    neighborhood: z.string().trim().min(2, "Informe o bairro.").max(80),
    city: z.string().trim().min(2, "Informe a cidade.").max(80),
    state: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Informe a UF com 2 letras.")
      .refine(isValidUf, "Selecione uma UF válida."),
  })
  .superRefine((value, ctx) => {
    if (!isValidCpfCnpj(value.cpfCnpj, value.personType)) {
      ctx.addIssue({
        code: "custom",
        path: ["cpfCnpj"],
        message: value.personType === "PF" ? "CPF inválido." : "CNPJ inválido.",
      });
    }
  });

export const signupBodySchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2, "Informe o nome da organização.")
      .max(120),
    email: z
      .string()
      .trim()
      .email("Informe um e-mail válido.")
      .max(200)
      .transform((value) => value.toLowerCase()),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE)
      .max(200),
    turnstileToken: z.string().max(4_000).optional(),
    /** Código de indicação (`?ref=`); formato validado em `saas-referral/code`. */
    ref: z.string().max(40).optional(),
    /**
     * Produto escolhido no site (`?produto=`): `leadforge_flow`, `erp_juridico`
     * ou o apelido `legispro`. Ausente = Flow. Valor fora da lista é recusado
     * (400), nunca vira Flow. O produto canônico sai de `resolveSignupProduct`.
     */
    produto: z
      .string()
      .max(40)
      .refine((value) => resolveSignupProduct(value).ok, "Produto inválido.")
      .optional(),
    /**
     * Plano e ciclo escolhidos na landing (Feature-036), como em `/assinar`:
     * `plano=basic|plus|premium` e `ciclo=monthly|yearly`. Só pré-selecionam;
     * combinação fora da lista é ignorada (nunca vira outro plano).
     */
    plano: z.string().max(20).optional(),
    ciclo: z.string().max(20).optional(),
    /** Dados cadastrais do titular (Feature-026.2). */
    contact: signupContactSchema,
    /**
     * Aceite dos Termos de Uso e da Política de Privacidade (Feature-033.C3).
     * Obrigatório; as versões precisam ser as vigentes (o servidor registra
     * data, hora, versões e IP truncado).
     */
    acceptTerms: z.literal(true, {
      message: "Aceite os Termos de Uso e a Política de Privacidade.",
    }),
    termsVersion: z.literal(SIGNUP_TERMS_VERSION, {
      message: "Os Termos mudaram. Atualize a página e aceite de novo.",
    }),
    privacyVersion: z.literal(SIGNUP_PRIVACY_VERSION, {
      message: "A Política mudou. Atualize a página e aceite de novo.",
    }),
  })
  .strict();

export type SignupBody = z.infer<typeof signupBodySchema>;

export const concludeBodySchema = z
  .object({
    /**
     * `provision_checkout` (Feature-036): checkout do LegisPro — cria a
     * organização sem parar no 2FA (convite depois do pagamento).
     */
    action: z.enum(["defer", "provision", "provision_checkout"]),
  })
  .strict();
