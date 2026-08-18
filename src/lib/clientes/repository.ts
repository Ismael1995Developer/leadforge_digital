/**
 * Repositório do módulo de Clientes — persistência no PostgreSQL (Prisma).
 * CRUD paginado + soft delete. Toda leitura ignora registros com `deletedAt`.
 */

import { prisma } from "@/lib/prisma";
import type { Client, Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { SpaceId } from "@/lib/spaces/config";
import { saveUpload, deleteUpload } from "@/lib/uploads/storage";
import { maskCpfCnpj, maskPhone } from "@/utils/masks";
import type { ClientDTO, ClientListFilters, ClientListResult } from "./types";
import type { ClientCreateInput, ClientUpdateInput } from "./validation";

const PAGE_SIZE = 20;
const TENANT_ID = "leadforge";

/** Serializa um Client do Prisma para o DTO da UI (datas em ISO). */
export function toClientDTO(c: Client): ClientDTO {
  return {
    ...c,
    startDate: c.startDate ? c.startDate.toISOString() : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    billingBlockedAt: c.billingBlockedAt
      ? c.billingBlockedAt.toISOString()
      : null,
  };
}

/** Converte a entrada validada (startDate string) no shape do Prisma. */
function toPrismaData(
  input: ClientCreateInput | ClientUpdateInput,
): Prisma.ClientUncheckedCreateInput | Prisma.ClientUncheckedUpdateInput {
  const { startDate, ...rest } = input;
  return {
    ...rest,
    ...(startDate !== undefined
      ? { startDate: startDate ? new Date(startDate) : null }
      : {}),
  };
}

/**
 * Lista LEVE de todos os clientes do espaço (id + nome), sem paginação —
 * para os selects de vínculo dos formulários (proposta, negócio, fatura,
 * tarefa, ferramenta, acesso, campanha, projeto). Sem isto os forms só
 * enxergavam a 1ª página (20) e clientes além dela não podiam ser
 * vinculados nem eram restaurados na edição (o <option> nem existia).
 */
export async function listClientOptions(): Promise<
  { id: string; companyName: string }[]
> {
  const space = await getActiveSpaceId();
  return prisma.client.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true, companyName: true },
    orderBy: { companyName: "asc" },
  });
}

/** Lista paginada de clientes (não deletados) + estatísticas por status. */
export async function listClients(
  filters: ClientListFilters,
): Promise<ClientListResult> {
  const space = await getActiveSpaceId();
  const page = Math.max(1, filters.page ?? 1);

  const where: Prisma.ClientWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.segment) where.segment = filters.segment;

  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { companyName: { contains: q, mode: "insensitive" } },
      { contactName: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { whatsapp: { contains: q.replace(/\D/g, "") || q } },
    ];
  }

  const statsBase: Prisma.ClientWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };

  const [total, rows, lead, negotiation, active, paused, cancelled] =
    await Promise.all([
      prisma.client.count({ where }),
      prisma.client.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.client.count({ where: { ...statsBase, status: "LEAD" } }),
      prisma.client.count({ where: { ...statsBase, status: "NEGOTIATION" } }),
      prisma.client.count({ where: { ...statsBase, status: "ACTIVE" } }),
      prisma.client.count({ where: { ...statsBase, status: "PAUSED" } }),
      prisma.client.count({ where: { ...statsBase, status: "CANCELLED" } }),
    ]);

  return {
    total,
    page,
    pageSize: PAGE_SIZE,
    stats: {
      total: lead + negotiation + active + paused + cancelled,
      lead,
      negotiation,
      active,
      paused,
      cancelled,
    },
    clients: rows.map(toClientDTO),
  };
}

/**
 * `spaceOverride` existe pra chamadores que já resolveram o espaço correto
 * sem cookie de sessão (ex.: aceite público de proposta → geração de
 * contrato) — sem isso, `getActiveSpaceId()` cai no espaço default e não
 * encontra o cliente de um espaço diferente de "marketing". Omitido,
 * comportamento idêntico ao anterior.
 */
export async function getClient(
  id: string,
  spaceOverride?: SpaceId,
): Promise<ClientDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const c = await prisma.client.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return c ? toClientDTO(c) : null;
}

export async function createClient(
  input: ClientCreateInput,
  userId?: string,
): Promise<ClientDTO> {
  const space = await getActiveSpaceId();
  const c = await prisma.client.create({
    data: {
      ...(toPrismaData(input) as Prisma.ClientUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
  });
  return toClientDTO(c);
}

export interface PublicClientInput {
  nome: string;
  whatsapp: string;
  email: string;
  personType?: "PF" | "PJ";
  /** Aceita com ou sem máscara — normalizado antes de comparar/gravar. */
  cpfCnpj?: string;
  space?: string;
  segment?: string;
  notes?: string;
}

/**
 * Busca um Client já cadastrado pelos formulários públicos do site (leads,
 * pacotes) por CPF/CNPJ → e-mail → WhatsApp, nessa ordem de prioridade —
 * evita duplicar cliente quando o mesmo lead preenche o formulário mais de
 * uma vez. `cpfCnpj`/`whatsapp` são gravados COM máscara (mesmo padrão do
 * cadastro do painel — ver ClienteForm), então a busca recalcula a máscara
 * canônica a partir dos dígitos em vez de comparar substring: como
 * maskCpfCnpj/maskPhone são funções puras, o mesmo número sempre produz a
 * mesma string gravada, então dá pra comparar por igualdade exata (rápido,
 * sem varrer a tabela inteira campo a campo).
 */
async function findExistingPublicClient(
  input: PublicClientInput,
  space: string,
): Promise<Client | null> {
  const cpfCnpjDigits = input.cpfCnpj?.replace(/\D/g, "") ?? "";
  if (cpfCnpjDigits) {
    const masked = maskCpfCnpj(cpfCnpjDigits, input.personType);
    const byDoc = await prisma.client.findFirst({
      where: { tenantId: TENANT_ID, space, deletedAt: null, cpfCnpj: masked },
    });
    if (byDoc) return byDoc;
  }

  const email = input.email?.trim();
  if (email) {
    const byEmail = await prisma.client.findFirst({
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        email: { equals: email, mode: "insensitive" },
      },
    });
    if (byEmail) return byEmail;
  }

  const whatsappDigits = input.whatsapp?.replace(/\D/g, "") ?? "";
  if (whatsappDigits) {
    const maskedWa = maskPhone(whatsappDigits);
    const byWhatsapp = await prisma.client.findFirst({
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        whatsapp: maskedWa,
      },
    });
    if (byWhatsapp) return byWhatsapp;
  }

  return null;
}

/**
 * Encontra ou cria um Client a partir de um formulário público (sem sessão —
 * `space` vem explícito do chamador, nunca de `getActiveSpaceId()`, que
 * depende de contexto de painel autenticado). Em caso de match, só
 * COMPLEMENTA campos vazios — nunca sobrescreve dado já preenchido (ex.: um
 * cliente já ACTIVE não regride pra LEAD, um e-mail já cadastrado não é
 * trocado por um diferente digitado num formulário novo).
 */
export async function findOrCreatePublicClient(
  input: PublicClientInput,
): Promise<{ client: ClientDTO; created: boolean }> {
  const space = input.space ?? "marketing";
  const existing = await findExistingPublicClient(input, space);

  if (existing) {
    const updated = await prisma.client.update({
      where: { id: existing.id },
      data: {
        contactName: existing.contactName ?? input.nome,
        email: existing.email ?? input.email,
        whatsapp: existing.whatsapp ?? input.whatsapp,
        cpfCnpj: existing.cpfCnpj ?? input.cpfCnpj ?? undefined,
        personType: existing.personType ?? input.personType ?? undefined,
        segment: existing.segment ?? input.segment ?? undefined,
      },
    });
    return { client: toClientDTO(updated), created: false };
  }

  const created = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space,
      companyName: input.nome,
      contactName: input.nome,
      whatsapp: input.whatsapp,
      email: input.email,
      cpfCnpj: input.cpfCnpj || null,
      personType: input.personType ?? null,
      segment: input.segment ?? null,
      status: "LEAD",
      notes: input.notes ?? null,
    },
  });
  return { client: toClientDTO(created), created: true };
}

export async function updateClient(
  id: string,
  input: ClientUpdateInput,
): Promise<ClientDTO> {
  const existing = await getClient(id);
  if (!existing) throw new NotFoundError("Cliente não encontrado");

  const c = await prisma.client.update({
    where: { id },
    data: toPrismaData(input) as Prisma.ClientUncheckedUpdateInput,
  });
  return toClientDTO(c);
}

export interface StrategicClientRow {
  id: string;
  companyName: string;
  segment: string | null;
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  hasCaseImage: boolean;
}

/** Clientes marcados como estratégicos (para exibir nas propostas). */
export async function getStrategicClients(): Promise<StrategicClientRow[]> {
  const rows = await prisma.client.findMany({
    where: {
      tenantId: TENANT_ID,
      strategic: true,
      deletedAt: null,
    },
    select: {
      id: true,
      companyName: true,
      segment: true,
      website: true,
      instagram: true,
      facebook: true,
      caseImagePath: true,
    },
    orderBy: { companyName: "asc" },
  });
  return rows.map(({ caseImagePath, ...rest }) => ({
    ...rest,
    hasCaseImage: caseImagePath !== null,
  }));
}

const CASE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const CASE_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** Envia (substituindo a anterior) a foto de case usada nas propostas. */
export async function setClientCaseImage(
  id: string,
  file: File,
): Promise<ClientDTO> {
  const existing = await getClient(id);
  if (!existing) throw new NotFoundError("Cliente não encontrado");
  if (!CASE_IMAGE_MIME_TYPES.has(file.type)) {
    throw new BadRequestError("Envie uma imagem JPG, PNG ou WEBP.");
  }
  if (file.size > CASE_IMAGE_MAX_BYTES) {
    throw new BadRequestError("Imagem muito grande (máx. 5MB).");
  }

  const saved = await saveUpload(file, "clientes/case");
  if (existing.caseImagePath) await deleteUpload(existing.caseImagePath);

  const c = await prisma.client.update({
    where: { id },
    data: { caseImagePath: saved.filePath },
  });
  return toClientDTO(c);
}

/** Caminho de armazenamento da foto de case (para servir publicamente). */
export async function getClientCaseImagePath(
  id: string,
): Promise<string | null> {
  const c = await prisma.client.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    select: { caseImagePath: true },
  });
  return c?.caseImagePath ?? null;
}

/** Remove a foto de case do cliente. */
export async function removeClientCaseImage(id: string): Promise<ClientDTO> {
  const existing = await getClient(id);
  if (!existing) throw new NotFoundError("Cliente não encontrado");
  if (existing.caseImagePath) await deleteUpload(existing.caseImagePath);

  const c = await prisma.client.update({
    where: { id },
    data: { caseImagePath: null },
  });
  return toClientDTO(c);
}

/** Soft delete: marca `deletedAt` (preserva o histórico). */
export async function softDeleteClient(id: string): Promise<void> {
  const existing = await getClient(id);
  if (!existing) throw new NotFoundError("Cliente não encontrado");

  await prisma.client.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
