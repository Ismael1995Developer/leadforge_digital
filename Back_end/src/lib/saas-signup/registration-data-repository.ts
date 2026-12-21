/**
 * Feature-077 — leitura e gravação dos dados cadastrais do titular
 * (`SaasSignupDraft` + `User.birthDate`), compartilhadas pela rota de
 * máquina do LegisPro e pela rota autenticada do checkout.
 *
 * As regras de conteúdo são as do cadastro (`signupContactSchema`), aplicadas
 * ao conjunto final (o que chegou + o que já estava gravado): o CPF/CNPJ já
 * salvo volta mascarado e não precisa ser digitado de novo. A data de
 * nascimento só é gravada se estiver vazia (18+, mesma regra do cadastro).
 *
 * Nada daqui vai para log: CPF/CNPJ, telefone, endereço e data são dados
 * pessoais. Só o nome do erro, quando o cliente do CRM falha.
 */

import type { PrismaClient } from "@prisma/client";

import { ForbiddenError } from "@backend/lib/api-errors";
import { logWarn } from "@backend/lib/observability/logger";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { maskDocument } from "@backend/lib/saas-checkout/state";

import { birthDateToDbValue, checkBirthDate } from "./age";
import { ensureAgencyClientFromSignup } from "./agency-client";
import {
  registrationDataRequired,
  registrationMissingFields,
  RegistrationDataPendingError,
  type RegistrationDataBody,
  type RegistrationField,
} from "./registration-data";
import {
  signupContactSchema,
  TRIAL_DEFAULT_ORGANIZATION_NAME,
} from "./validation";

const LEGISPRO_PRODUCT_KEY = "erp_juridico";

const digits = (value: string) => value.replace(/\D/g, "");

export interface RegistrationDataValues {
  contactName: string | null;
  personType: "PF" | "PJ" | null;
  /** Sempre mascarado ("•••.•••.789-01"); nunca o número inteiro. */
  cpfCnpj: string | null;
  phone: string | null;
  birthDate: string | null;
  zipCode: string | null;
  streetName: string | null;
  streetNumber: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

export interface RegistrationDataView {
  signupVia: string | null;
  intent: string | null;
  trialEndsAt: string | null;
  /** Coleta exigida para esta conta (hoje: criada pelo Google). */
  required: boolean;
  profileComplete: boolean;
  missingFields: RegistrationField[];
  values: RegistrationDataValues;
  /** Pré-preenchimento sugerido (o nome que veio do Google), não gravado. */
  suggestions: { contactName: string | null };
}

export type RegistrationSaveResult =
  | { ok: true; view: RegistrationDataView }
  | { ok: false; fieldErrors: Partial<Record<string, string>> };

const USER_SELECT = {
  name: true,
  active: true,
  isMasterAdmin: true,
  birthDate: true,
  signupDraft: true,
} as const;

function isoDay(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

async function trialEndsAtFor(
  db: PrismaClient,
  organizationId: string | null,
): Promise<string | null> {
  if (!organizationId) return null;
  const grant = await db.saasPromotionGrant.findFirst({
    where: { organizationId, product: { key: LEGISPRO_PRODUCT_KEY } },
    select: { endsAt: true },
  });
  return grant?.endsAt.toISOString() ?? null;
}

type LoadedUser = NonNullable<Awaited<ReturnType<typeof loadUser>>>;

function loadUser(db: PrismaClient, userId: string) {
  return db.user.findUnique({ where: { id: userId }, select: USER_SELECT });
}

function buildView(
  user: LoadedUser,
  trialEndsAt: string | null,
): RegistrationDataView {
  const draft = user.signupDraft;
  const missingFields = registrationMissingFields(draft, user.birthDate);
  const signupVia = draft?.signupVia ?? null;
  return {
    signupVia,
    intent: draft?.intent ?? null,
    trialEndsAt,
    required: registrationDataRequired(signupVia),
    profileComplete: missingFields.length === 0,
    missingFields,
    values: {
      contactName: draft?.contactName ?? null,
      personType: draft?.personType ?? null,
      cpfCnpj: maskDocument(draft?.cpfCnpj ?? null),
      phone: draft?.phone ?? null,
      birthDate: isoDay(user.birthDate),
      zipCode: draft?.zipCode ?? null,
      streetName: draft?.streetName ?? null,
      streetNumber: draft?.streetNumber ?? null,
      complement: draft?.complement ?? null,
      neighborhood: draft?.neighborhood ?? null,
      city: draft?.city ?? null,
      state: draft?.state ?? null,
    },
    suggestions: {
      contactName:
        !draft?.contactName && registrationDataRequired(signupVia)
          ? user.name?.trim() || null
          : null,
    },
  };
}

/** Estado dos dados cadastrais do titular (`organizationId` dá o fim do teste). */
export async function loadRegistrationData(
  db: PrismaClient,
  userId: string,
  organizationId: string | null,
): Promise<RegistrationDataView> {
  const user = await loadUser(db, userId);
  if (!user?.active || user.isMasterAdmin) {
    throw new ForbiddenError("Conta indisponível.");
  }
  return buildView(user, await trialEndsAtFor(db, organizationId));
}

/** Valor do corpo quando veio; senão o gravado (campo ausente = manter). */
function pick(
  sent: string | undefined,
  stored: string | null | undefined,
): string {
  return sent !== undefined ? sent : (stored ?? "");
}

/**
 * Valida o conjunto e grava no rascunho do titular (e a data de nascimento,
 * se vazia). Depois, cria/completa o cliente do CRM da agência — efeito
 * secundário: a falha é registrada sem dado pessoal e não derruba a gravação.
 */
export async function saveRegistrationData(
  db: PrismaClient,
  userId: string,
  organizationId: string | null,
  body: RegistrationDataBody,
  now: Date,
): Promise<RegistrationSaveResult> {
  const user = await loadUser(db, userId);
  if (!user?.active || user.isMasterAdmin) {
    throw new ForbiddenError("Conta indisponível.");
  }
  const draft = user.signupDraft;
  const fieldErrors: Partial<Record<string, string>> = {};

  // Documento: vazio no corpo = manter o gravado (que volta mascarado).
  const sentDocument = digits(body.cpfCnpj ?? "");
  const keepDocument = sentDocument === "" && Boolean(draft?.cpfCnpj);
  const personType = keepDocument
    ? (draft?.personType ?? undefined)
    : (body.personType ?? draft?.personType ?? undefined);
  if (
    keepDocument &&
    body.personType !== undefined &&
    body.personType !== draft?.personType
  ) {
    fieldErrors.cpfCnpj =
      body.personType === "PF" ? "Informe o CPF." : "Informe o CNPJ.";
  }

  const parsed = signupContactSchema.safeParse({
    fullName: pick(body.contactName, draft?.contactName),
    personType,
    cpfCnpj: keepDocument ? (draft?.cpfCnpj ?? "") : sentDocument,
    phone: pick(body.phone, draft?.phone),
    zipCode: pick(body.zipCode, draft?.zipCode),
    streetName: pick(body.streetName, draft?.streetName),
    streetNumber: pick(body.streetNumber, draft?.streetNumber),
    complement:
      body.complement !== undefined
        ? body.complement
        : (draft?.complement ?? undefined),
    neighborhood: pick(body.neighborhood, draft?.neighborhood),
    city: pick(body.city, draft?.city),
    state: pick(body.state, draft?.state),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      const field = key === "fullName" ? "contactName" : key;
      fieldErrors[field] ??= issue.message;
    }
  }

  // Data de nascimento: só grava se vazia; nunca troca a já informada.
  let birthDate: Date | null = null;
  if (!user.birthDate) {
    const check = checkBirthDate(body.birthDate ?? "", now);
    if (!body.birthDate) {
      fieldErrors.birthDate = "Informe a data de nascimento.";
    } else if (!check.ok) {
      fieldErrors.birthDate = check.message;
    } else {
      birthDate = birthDateToDbValue(check.birthDate);
    }
  }

  if (!parsed.success || Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const contact = parsed.data;
  const data = {
    contactName: contact.fullName,
    personType: contact.personType,
    cpfCnpj: digits(contact.cpfCnpj),
    phone: digits(contact.phone),
    zipCode: digits(contact.zipCode),
    streetName: contact.streetName,
    streetNumber: contact.streetNumber,
    complement: contact.complement || null,
    neighborhood: contact.neighborhood,
    city: contact.city,
    state: contact.state,
  };
  await saasTransaction(db, async (tx) => {
    await tx.saasSignupDraft.upsert({
      where: { userId },
      update: data,
      create: {
        userId,
        organizationName: TRIAL_DEFAULT_ORGANIZATION_NAME,
        productKey: LEGISPRO_PRODUCT_KEY,
        ...data,
      },
    });
    if (birthDate) {
      await tx.user.updateMany({
        where: { id: userId, birthDate: null },
        data: { birthDate },
      });
    }
  });

  await ensureAgencyClientFromSignup(userId).catch(async (error: unknown) => {
    await logWarn({
      scope: "saas.signup.registration",
      action: "agency_client_failed",
      message: "Falha ao criar ou completar o cliente da agência.",
      metadata: { error: error instanceof Error ? error.name : "desconhecido" },
    }).catch(() => undefined);
  });

  return {
    ok: true,
    view: await loadRegistrationData(db, userId, organizationId),
  };
}

/**
 * Trava do pagamento: conta do teste criada pelo Google não contrata nem
 * paga sem os dados obrigatórios. As outras contas passam como sempre.
 */
export async function assertRegistrationDataComplete(
  db: PrismaClient,
  userId: string,
): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { birthDate: true, signupDraft: true },
  });
  if (!user || !registrationDataRequired(user.signupDraft?.signupVia)) return;
  const missing = registrationMissingFields(user.signupDraft, user.birthDate);
  if (missing.length > 0) throw new RegistrationDataPendingError(missing);
}
