/**
 * Feature-026.2 — cliente da agência (lista de clientes do CRM da LeadForge) a
 * partir do cadastro SaaS: nome completo, e-mail, CPF/CNPJ, endereço e telefone
 * informados no cadastro.
 *
 * Roda quando o e-mail é confirmado (link ou código) — nunca no cadastro cru,
 * para a lista não encher de contas que ninguém confirmou. Idempotente: se já
 * existe cliente ativo da agência com o mesmo e-mail, só completa o que faltar
 * (nunca sobrescreve dado já preenchido nem reativa registro apagado). Efeito
 * secundário: quem chama engole a falha.
 */
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";

export type AgencyClientResult =
  | { kind: "created"; clientId: string }
  | { kind: "completed"; clientId: string }
  | { kind: "unchanged"; clientId: string }
  | { kind: "no_signup_data" };

export async function ensureAgencyClientFromSignup(
  userId: string,
): Promise<AgencyClientResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, signupDraft: true },
  });
  const draft = user?.signupDraft;
  if (!user || !draft || !draft.contactName || !draft.cpfCnpj) {
    return { kind: "no_signup_data" };
  }
  const email = user.email.trim().toLowerCase();

  const existing = await prisma.client.findFirst({
    where: {
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      deletedAt: null,
      email: { equals: email, mode: "insensitive" },
    },
  });

  const fromDraft = {
    contactName: draft.contactName,
    phone: draft.phone,
    personType: draft.personType,
    cpfCnpj: draft.cpfCnpj,
    zipCode: draft.zipCode,
    streetName: draft.streetName,
    streetNumber: draft.streetNumber,
    complement: draft.complement,
    neighborhood: draft.neighborhood,
    city: draft.city,
    state: draft.state,
  };

  if (!existing) {
    const created = await prisma.client.create({
      data: {
        tenantId: AGENCY_CRM_TENANT_ID,
        space: AGENCY_CRM_SPACE,
        companyName: draft.organizationName,
        email,
        status: "LEAD",
        segment: "SaaS",
        data: { origin: "saas-signup", userId, productKey: draft.productKey },
        ...fromDraft,
      },
      select: { id: true },
    });
    return { kind: "created", clientId: created.id };
  }

  // Só completa o que está vazio.
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fromDraft)) {
    const current = (existing as unknown as Record<string, unknown>)[key];
    if (
      (current === null || current === undefined || current === "") &&
      value
    ) {
      patch[key] = value;
    }
  }
  if (Object.keys(patch).length === 0) {
    return { kind: "unchanged", clientId: existing.id };
  }
  await prisma.client.update({ where: { id: existing.id }, data: patch });
  return { kind: "completed", clientId: existing.id };
}
