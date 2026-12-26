import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";

import { SIGNUP_PRODUCT_KEY, type SignupProductKey } from "./key";
import type { SignupPlanChoice } from "./destination";
import { birthDateToDbValue, type BirthDate } from "./age";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "./terms";
import { normalizeReferralCode } from "../saas-referral/code";
import { attributeSignup } from "../saas-referral/repository";
import { saasTransaction } from "../saas-billing/transaction";
import { markWaitlistSignup } from "../saas-waitlist/admin";

const PASSWORD_COST = 12;

/** Feature-074.3: intenção do cadastro no rascunho. */
export type SignupIntent = "trial" | "purchase";

export type RegisterResult =
  | { outcome: "created"; userId: string }
  | { outcome: "existing"; resendUserId: string | null };

/**
 * Cria a conta pendente ou não mexe na conta que já existe.
 * Não confirma e-mail, não abre organização e não cria membership.
 */
export interface SignupContact {
  fullName: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  phone: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
}

export async function registerPublicSignup(input: {
  organizationName: string;
  email: string;
  password: string;
  ref?: string;
  /** Produto escolhido (lista fechada). Ausente = Flow. */
  productKey?: SignupProductKey;
  /** Obrigatório no cadastro público (validado em `signupBodySchema`); opcional
   * aqui para os chamadores internos/testes que só criam a conta. */
  contact?: SignupContact;
  /** Aceite dos termos (033.C3), gravado junto com a conta. IP já truncado. */
  consent?: { ipTruncated: string | null; userAgent: string | null };
  /**
   * Feature-036: plano/ciclo da landing, já validados por
   * `parseSignupPlanChoice`. Ficam no rascunho para a escolha sobreviver à
   * confirmação do e-mail em outro aparelho (o cookie é só atalho).
   */
  planChoice?: SignupPlanChoice | null;
  /**
   * Feature-049: maioridade já conferida por `checkBirthDate` na borda. Sem
   * ela a conta nasce pendente de declaração (completa no primeiro login).
   */
  adult?: { birthDate: BirthDate | null; declaredAt: Date };
  /**
   * Feature-074.3: intenção gravada pelo servidor (`trial` só depois de a
   * política confirmar o teste). Ausente = compra, como sempre.
   */
  intent?: SignupIntent;
  /** Feature-078: código do convênio, só o formato; revalidado na concessão. */
  agreementCode?: string | null;
}): Promise<RegisterResult> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, emailVerifiedAt: true },
  });
  if (existing) {
    // Cadastro retomado (conta ainda não confirmada): vale a intenção do
    // último pedido, no mesmo produto e só antes de a organização existir.
    // Conta confirmada não muda nada (a resposta é a mesma de sempre).
    if (!existing.emailVerifiedAt && input.intent) {
      await prisma.saasSignupDraft.updateMany({
        where: {
          userId: existing.id,
          consumedAt: null,
          productKey: input.productKey ?? SIGNUP_PRODUCT_KEY,
        },
        data: {
          intent: input.intent,
          ...(input.agreementCode
            ? { agreementCode: input.agreementCode }
            : {}),
        },
      });
    }
    return existingResult(existing);
  }

  // A senha em claro não segue adiante: só o hash.
  const { password: plainPassword, ...signup } = input;
  const password = await bcrypt.hash(plainPassword, PASSWORD_COST);
  try {
    const created = await saasTransaction(prisma, (tx) =>
      createSignupAccount(tx, {
        ...signup,
        email,
        passwordHash: password,
        emailVerifiedAt: null,
      }),
    );
    // Lista de espera (055.3): marca a conversão. Efeito secundário, nunca lança.
    await markWaitlistSignup(
      prisma,
      email,
      input.productKey ?? SIGNUP_PRODUCT_KEY,
    );
    return { outcome: "created", userId: created.id };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const raced = await prisma.user.findUnique({
        where: { email },
        select: { id: true, emailVerifiedAt: true },
      });
      if (raced) return existingResult(raced);
    }
    throw error;
  }
}

export type SignupAccountInput = Omit<
  Parameters<typeof registerPublicSignup>[0],
  "password" | "email"
> & {
  /** Já em minúsculas. */
  email: string;
  /**
   * Hash bcrypt, ou `null` na conta criada pelo cadastro social (Feature-076.5):
   * sem senha nenhuma, `hasPassword = false`.
   */
  passwordHash: string | null;
  /** Só o cadastro social com posse comprovada grava a confirmação aqui. */
  emailVerifiedAt: Date | null;
  /** Nome vindo do provedor (076.5); sem ele vale a regra da 074. */
  name?: string | null;
  /**
   * Feature-076.7: origem da conta, só para o funil. Sem ela: `password`
   * quando há senha.
   */
  via?: SignupVia;
};

/** Como a conta do cadastro foi criada (funil, Feature-076.7). */
export type SignupVia = "password" | "google" | "microsoft";

/**
 * Feature-076.5: as linhas do cadastro público (usuário, rascunho, aceite dos
 * termos e indicação) dentro da transação de quem chama. Usada pelo cadastro
 * com senha (`registerPublicSignup`) e pelo social, que soma a identidade e o
 * consumo do ticket na MESMA transação. Papel, espaços e tenant são os mesmos
 * nos dois caminhos: nada vem do provedor.
 */
export async function createSignupAccount(
  tx: Prisma.TransactionClient,
  input: SignupAccountInput,
): Promise<{ id: string }> {
  const email = input.email;
  const providerName = input.name?.trim().slice(0, 120);
  const user = await tx.user.create({
    data: {
      // Teste do LegisPro (074.3): sem nome informado, a parte do e-mail
      // antes do @ (dado da própria pessoa, editável no perfil), nunca o
      // nome genérico do escritório.
      name: providerName
        ? providerName
        : input.intent === "trial"
          ? email.split("@")[0]!.slice(0, 120)
          : input.organizationName,
      email,
      password: input.passwordHash,
      hasPassword: input.passwordHash !== null,
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      whatsappSpaces: [],
      emailNotifications: [],
      active: true,
      isMasterAdmin: false,
      emailVerifiedAt: input.emailVerifiedAt,
      ...(input.adult
        ? {
            birthDate: input.adult.birthDate
              ? birthDateToDbValue(input.adult.birthDate)
              : null,
            adultDeclaredAt: input.adult.declaredAt,
            adultDeclarationVersion: ADULT_DECLARATION_VERSION,
          }
        : {}),
    },
    select: { id: true },
  });
  await tx.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: input.organizationName,
      productKey: input.productKey ?? SIGNUP_PRODUCT_KEY,
      contactName: input.contact?.fullName,
      personType: input.contact?.personType,
      cpfCnpj: input.contact?.cpfCnpj?.replace(/\D/g, ""),
      phone: input.contact?.phone?.replace(/\D/g, ""),
      zipCode: input.contact?.zipCode?.replace(/\D/g, ""),
      streetName: input.contact?.streetName,
      streetNumber: input.contact?.streetNumber,
      complement: input.contact?.complement || null,
      neighborhood: input.contact?.neighborhood,
      city: input.contact?.city,
      state: input.contact?.state,
      packageCode: input.planChoice?.plano ?? null,
      billingCycle: input.planChoice?.ciclo ?? null,
      intent: input.intent ?? null,
      agreementCode: input.agreementCode ?? null,
      signupVia: input.via ?? (input.passwordHash !== null ? "password" : null),
    },
  });
  if (input.consent) {
    await tx.signupTermsAcceptance.create({
      data: {
        userId: user.id,
        termsVersion: SIGNUP_TERMS_VERSION,
        privacyVersion: SIGNUP_PRIVACY_VERSION,
        adultDeclarationVersion: input.adult ? ADULT_DECLARATION_VERSION : null,
        ipTruncated: input.consent.ipTruncated,
        userAgent: input.consent.userAgent?.slice(0, 200) ?? null,
      },
    });
  }
  // Indicação (021.6): código inválido ou desconhecido é ignorado.
  await attributeSignup(tx, {
    code: normalizeReferralCode(input.ref),
    userId: user.id,
    email,
    productKey: input.productKey ?? SIGNUP_PRODUCT_KEY,
  });
  return user;
}

function existingResult(user: {
  id: string;
  emailVerifiedAt: Date | null;
}): RegisterResult {
  return {
    outcome: "existing",
    resendUserId: user.emailVerifiedAt ? null : user.id,
  };
}
