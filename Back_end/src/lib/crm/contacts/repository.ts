/**
 * Repositório de Contatos do CRM — persistência no PostgreSQL (Prisma).
 * Telefones/whatsapp são normalizados (só dígitos) antes de gravar, para que
 * a checagem de duplicidade seja uma comparação exata, não um "contains"
 * sensível à máscara. E-mail é normalizado para minúsculas pelo mesmo motivo.
 */

import { prisma } from "@backend/lib/prisma";
import type { CrmContact, Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import type {
  CrmContactDTO,
  CrmContactDuplicate,
  CrmContactListFilters,
} from "./types";
import type {
  CrmContactCreateInput,
  CrmContactUpdateInput,
} from "./validation";

type ContactWithClient = CrmContact & {
  client?: { companyName: string } | null;
};

function onlyDigits(v: string | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  const d = v.replace(/\D/g, "");
  return d.length ? d : null;
}

export function toCrmContactDTO(c: ContactWithClient): CrmContactDTO {
  return {
    ...c,
    consentAt: c.consentAt ? c.consentAt.toISOString() : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    clientName: c.client?.companyName ?? null,
  };
}

function toPrismaData(input: CrmContactCreateInput | CrmContactUpdateInput) {
  const { consentAt, phone, phoneSecondary, whatsapp, email, ...rest } = input;
  return {
    ...rest,
    ...(phone !== undefined ? { phone: onlyDigits(phone) } : {}),
    ...(phoneSecondary !== undefined
      ? { phoneSecondary: onlyDigits(phoneSecondary) }
      : {}),
    ...(whatsapp !== undefined ? { whatsapp: onlyDigits(whatsapp) } : {}),
    ...(email !== undefined
      ? { email: email ? email.trim().toLowerCase() : null }
      : {}),
    ...(consentAt !== undefined
      ? { consentAt: consentAt ? new Date(consentAt) : null }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.CrmContactInclude;

export async function listCrmContacts(
  filters: CrmContactListFilters = {},
): Promise<CrmContactDTO[]> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const where: Prisma.CrmContactWhereInput = {
    tenantId,
    space,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.q) {
    const q = filters.q.trim();
    const digits = q.replace(/\D/g, "");
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      ...(digits
        ? [{ whatsapp: { contains: digits } }, { phone: { contains: digits } }]
        : []),
    ];
  }
  const rows = await prisma.crmContact.findMany({
    where,
    orderBy: { name: "asc" },
    include: includeClient,
  });
  return rows.map(toCrmContactDTO);
}

/** Lista leve (id + nome + empresa) para selects — mesmo padrão de listClientOptions. */
export async function listCrmContactOptions(
  clientId?: string,
): Promise<{ id: string; name: string; clientId: string | null }[]> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  return prisma.crmContact.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(clientId ? { clientId } : {}),
    },
    select: { id: true, name: true, clientId: true },
    orderBy: { name: "asc" },
  });
}

export async function getCrmContact(id: string): Promise<CrmContactDTO | null> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const c = await prisma.crmContact.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: includeClient,
  });
  return c ? toCrmContactDTO(c) : null;
}

/**
 * Possíveis duplicatas por e-mail/telefone/whatsapp — usado para alertar
 * (não bloquear) antes de criar um contato novo (item 1 do briefing).
 */
export async function findCrmContactDuplicates(input: {
  email?: string;
  phone?: string;
  whatsapp?: string;
  excludeId?: string;
}): Promise<CrmContactDuplicate[]> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const email = input.email?.trim().toLowerCase() || undefined;
  const phone = onlyDigits(input.phone) || undefined;
  const whatsapp = onlyDigits(input.whatsapp) || undefined;

  const or: Prisma.CrmContactWhereInput[] = [];
  if (email) or.push({ email });
  if (phone) or.push({ phone });
  if (whatsapp) or.push({ whatsapp });
  if (or.length === 0) return [];

  const rows = await prisma.crmContact.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      OR: or,
      ...(input.excludeId ? { NOT: { id: input.excludeId } } : {}),
    },
    include: includeClient,
    take: 5,
  });

  return rows.map((r) => {
    const matchedBy: CrmContactDuplicate["matchedBy"] =
      email && r.email === email
        ? "email"
        : whatsapp && r.whatsapp === whatsapp
          ? "whatsapp"
          : "phone";
    return {
      id: r.id,
      name: r.name,
      matchedBy,
      clientName: r.client?.companyName ?? null,
    };
  });
}

export async function createCrmContact(
  input: CrmContactCreateInput,
  userId?: string,
): Promise<CrmContactDTO> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const c = await prisma.crmContact.create({
    data: {
      ...(toPrismaData(input) as Prisma.CrmContactUncheckedCreateInput),
      tenantId,
      space,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toCrmContactDTO(c);
}

export async function updateCrmContact(
  id: string,
  input: CrmContactUpdateInput,
): Promise<CrmContactDTO> {
  const existing = await getCrmContact(id);
  if (!existing) throw new NotFoundError("Contato não encontrado");
  const c = await prisma.crmContact.update({
    where: { id },
    data: toPrismaData(input) as Prisma.CrmContactUncheckedUpdateInput,
    include: includeClient,
  });
  return toCrmContactDTO(c);
}

export async function softDeleteCrmContact(id: string): Promise<void> {
  const existing = await getCrmContact(id);
  if (!existing) throw new NotFoundError("Contato não encontrado");
  await prisma.crmContact.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
