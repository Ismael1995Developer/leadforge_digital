/**
 * Estado de quem abre o checkout do LegisPro (Feature-036).
 *
 * - `anon`: sem sessão → a tela cobre cadastro + código + pagamento;
 * - `master`: sessão do Master → mensagem explícita (o Master não contrata em
 *   nome do cliente) e nenhum formulário;
 * - `subscriber`: o LegisPro já foi pago → a área do assinante é /conta/plano;
 * - `needs_org`: conta confirmada, organização ainda não criada;
 * - `ready`: organização criada → cotação e pagamento.
 *
 * Os dados do titular voltam já mascarados (CPF/CNPJ só com os últimos
 * dígitos); nada aqui decide preço.
 */

import type { PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import {
  parseSignupPlanChoice,
  type SignupPlanChoice,
} from "../saas-signup/destination";
import { hasActiveExemption } from "../saas-billing/exemption-guard";
import { PAID_STATUSES } from "../saas-billing/state-machine";
import { organizationIdForUser } from "../client-hub/access";
import {
  registrationDataRequired,
  registrationMissingFields,
  type RegistrationField,
} from "../saas-signup/registration-data";

export interface CheckoutContact {
  fullName: string | null;
  personType: "PF" | "PJ" | null;
  documentMasked: string | null;
  phone: string | null;
  zipCode: string | null;
  streetName: string | null;
  streetNumber: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

/**
 * Feature-077: dados cadastrais exigidos antes de pagar (conta do teste
 * criada pelo Google). `required` falso = fluxo de sempre.
 */
export interface CheckoutRegistration {
  required: boolean;
  missingFields: RegistrationField[];
  /** Data de nascimento já gravada (não é pedida de novo nem exibida). */
  birthDateSet: boolean;
  /** Nome que veio do Google, só para pré-preencher. */
  suggestedName: string | null;
}

export type CheckoutState =
  | { kind: "anon" }
  | { kind: "master" }
  | { kind: "subscriber" }
  | {
      kind: "needs_org" | "ready";
      email: string;
      organizationName: string | null;
      contact: CheckoutContact | null;
      draftPlan: SignupPlanChoice | null;
      /** Feature-074.3: intenção do rascunho (nulo = legado = compra). */
      intent: "trial" | "purchase" | null;
      /** Fim do teste concedido (ISO); nulo sem teste ou antes da concessão. */
      trialEndsAt: string | null;
      registration: CheckoutRegistration;
      /** Feature-078: convênio pedido no cadastro (só o código). */
      agreementCode: string | null;
    };

const PRODUCT_KEY = "erp_juridico";

/** "12345678901" → "•••.•••.789-01"; CNPJ → só os 6 últimos. */
export function maskDocument(digits: string | null): string | null {
  if (!digits) return null;
  const d = digits.replace(/\D/g, "");
  if (d.length === 11) return `•••.•••.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `••.•••.•••/${d.slice(8, 12)}-${d.slice(12)}`;
  return null;
}

export async function loadCheckoutState(
  userId: string | null,
  db: PrismaClient = prisma,
): Promise<CheckoutState> {
  if (!userId) return { kind: "anon" };
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      name: true,
      birthDate: true,
      active: true,
      isMasterAdmin: true,
      emailVerifiedAt: true,
      signupDraft: true,
    },
  });
  if (!user?.active) return { kind: "anon" };
  if (user.isMasterAdmin) return { kind: "master" };

  const draft = user.signupDraft;
  const contact: CheckoutContact | null = draft
    ? {
        fullName: draft.contactName,
        personType: draft.personType,
        documentMasked: maskDocument(draft.cpfCnpj),
        phone: draft.phone,
        zipCode: draft.zipCode,
        streetName: draft.streetName,
        streetNumber: draft.streetNumber,
        complement: draft.complement,
        neighborhood: draft.neighborhood,
        city: draft.city,
        state: draft.state,
      }
    : null;
  const draftPlan =
    draft?.packageCode && draft.billingCycle
      ? parseSignupPlanChoice(`${draft.packageCode}.${draft.billingCycle}`)
      : null;

  const required = registrationDataRequired(draft?.signupVia);
  const registration: CheckoutRegistration = {
    required,
    missingFields: required
      ? registrationMissingFields(draft, user.birthDate)
      : [],
    birthDateSet: user.birthDate !== null,
    suggestedName:
      required && !draft?.contactName ? user.name?.trim() || null : null,
  };

  const intent =
    draft?.intent === "trial" || draft?.intent === "purchase"
      ? draft.intent
      : null;
  const organization = await organizationIdForUser(userId);
  if (organization) {
    const paid = await db.saasSubscription.count({
      where: {
        organizationId: organization.id,
        product: { key: PRODUCT_KEY },
        status: { in: [...PAID_STATUSES] },
      },
    });
    if (paid > 0) return { kind: "subscriber" };
    // Bug-044: isento não passa pelo checkout; o plano concedido aparece em /conta/plano.
    if (
      await hasActiveExemption(db, {
        organizationId: organization.id,
        product: { key: PRODUCT_KEY },
        now: new Date(),
      })
    ) {
      return { kind: "subscriber" };
    }
    const grant = await db.saasPromotionGrant.findFirst({
      where: {
        organizationId: organization.id,
        product: { key: PRODUCT_KEY },
      },
      select: { endsAt: true },
    });
    return {
      kind: "ready",
      email: user.email,
      organizationName: organization.name,
      contact,
      draftPlan,
      intent,
      agreementCode: draft?.agreementCode ?? null,
      trialEndsAt: grant?.endsAt.toISOString() ?? null,
      registration,
    };
  }
  return {
    kind: "needs_org",
    email: user.email,
    organizationName: draft?.organizationName ?? null,
    contact,
    draftPlan,
    intent,
    agreementCode: draft?.agreementCode ?? null,
    trialEndsAt: null,
    registration,
  };
}
