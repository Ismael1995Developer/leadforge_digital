import { z } from "zod";

import { agreementJoinSchema } from "@backend/lib/saas-agreements/validation";

import { isValidUf } from "@backend/lib/prospect/scrape/br-locations";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";

import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@backend/lib/auth/password-policy";

import { checkBirthDate } from "./age";
import { resolveSignupProduct } from "./products";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "./terms";

const digits = (value: string) => value.replace(/\D/g, "");

/** Dados cadastrais do titular (Feature-026.2). */
export const signupContactSchema = z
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

/**
 * Maioridade (Feature-049, ECA Digital): data de nascimento + declaração.
 * Reusado no cadastro, no checkout, no convite e na tela de completar o
 * cadastro. A idade é conferida no servidor com o relógio da requisição.
 */
export const adultDeclarationFields = {
  birthDate: z
    .string({ message: "Informe a data de nascimento." })
    .max(10)
    .superRefine((value, ctx) => {
      const check = checkBirthDate(value, new Date());
      if (!check.ok) ctx.addIssue({ code: "custom", message: check.message });
    }),
  adultDeclaration: z.literal(true, {
    message: "Confirme que tem 18 anos ou mais e que conhece o ECA Digital.",
  }),
  adultDeclarationVersion: z.literal(ADULT_DECLARATION_VERSION, {
    message: "A declaração mudou. Atualize a página e confirme de novo.",
  }),
};

export const adultDeclarationSchema = z.object(adultDeclarationFields).strict();

export type AdultDeclarationBody = z.infer<typeof adultDeclarationSchema>;

/**
 * Completar o cadastro de conta antiga (Feature-049.4): aqui a idade NÃO é
 * recusada no schema — quem informa menos de 18 tem a conta bloqueada pelo
 * serviço (`completeAdultDeclaration`), não só recebe um 400.
 */
export const adultCompletionSchema = z
  .object({
    birthDate: z.string({ message: "Informe a data de nascimento." }).max(10),
    adultDeclaration: adultDeclarationFields.adultDeclaration,
    adultDeclarationVersion: adultDeclarationFields.adultDeclarationVersion,
  })
  .strict();

/** Feature-074.3: nome padrão, editável, do escritório criado pelo teste. */
export const TRIAL_DEFAULT_ORGANIZATION_NAME = "Meu escritório";

/** Intenção do cadastro na URL/corpo: `teste` (Testar grátis) ou `compra`. */
export const SIGNUP_INTENTS = ["teste", "compra"] as const;
export type SignupIntentParam = (typeof SIGNUP_INTENTS)[number];

/**
 * Feature-074.3: produto do LegisPro (`erp_juridico` ou o apelido). Só ele
 * dispensa a data de nascimento e só ele tem o cadastro de teste enxuto.
 */
function isLegisproSignup(produto: string | undefined): boolean {
  const resolved = resolveSignupProduct(produto);
  return resolved.ok && resolved.productKey === "erp_juridico";
}

/**
 * Forma do corpo, sem as regras que dependem de produto e intenção. Exportada
 * só para testes de campo isolado; a borda usa `signupBodySchema`.
 */
export const signupBodyObject = z
  .object({
    /** Ausente só no teste do LegisPro (vira `TRIAL_DEFAULT_ORGANIZATION_NAME`). */
    organizationName: z
      .string()
      .trim()
      .min(2, "Informe o nome da organização.")
      .max(120)
      .optional(),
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
    /**
     * Dados cadastrais do titular (Feature-026.2). Ausentes só no teste do
     * LegisPro (Feature-074.3): são pedidos na contratação.
     */
    contact: signupContactSchema.optional(),
    /**
     * Feature-074.3: `teste` = Testar grátis (só LegisPro); `compra` ou
     * ausente = Assinar. Só registra o pedido: quem concede é o servidor, que
     * confere a política do teste no cadastro e de novo na concessão.
     */
    intencao: z.enum(SIGNUP_INTENTS).optional(),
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
    ...adultDeclarationFields,
    /**
     * Feature-074.3: a data é opcional no LegisPro (a declaração continua
     * obrigatória); quando informada, a mesma regra de idade vale. Nos outros
     * produtos a obrigatoriedade volta no `superRefine` abaixo.
     */
    birthDate: adultDeclarationFields.birthDate.optional(),
  })
  .strict();

export const signupBodySchema = signupBodyObject.superRefine((value, ctx) => {
  const legispro = isLegisproSignup(value.produto);
  const trial = value.intencao === "teste";
  if (trial && !legispro) {
    ctx.addIssue({
      code: "custom",
      path: ["intencao"],
      message: "O teste grátis não está disponível para este produto.",
    });
    return;
  }
  if (!legispro && value.birthDate === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["birthDate"],
      message: "Informe a data de nascimento.",
    });
  }
  if (!trial && value.contact === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["contact"],
      message: "Informe os dados cadastrais.",
    });
  }
  if (!trial && value.organizationName === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["organizationName"],
      message: "Informe o nome da organização.",
    });
  }
});

export type SignupBody = z.infer<typeof signupBodySchema>;

export const concludeBodySchema = z
  .object({
    /**
     * Feature-078: convênio do teste (código + dados que ele exige). Só em
     * `provision_trial`; o servidor valida tudo na transação da concessão.
     */
    convenio: agreementJoinSchema.optional(),
    /**
     * `provision_checkout` (Feature-036): checkout do LegisPro — cria a
     * organização sem parar no 2FA (convite depois do pagamento).
     * `provision_trial` (Feature-074.3): teste do LegisPro — confere a
     * política de novo e concede o teste, sem cobrança nem plano.
     */
    action: z.enum([
      "defer",
      "provision",
      "provision_checkout",
      "provision_trial",
    ]),
  })
  .strict()
  .refine((v) => !v.convenio || v.action === "provision_trial", {
    path: ["convenio"],
    message: "Convênio só no teste grátis.",
  });
