/**
 * Repositório do módulo de Clientes — persistência no PostgreSQL (Prisma).
 * CRUD paginado + soft delete. Toda leitura ignora registros com `deletedAt`.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import type { SpaceId } from "@backend/lib/spaces/config";
import { saveUpload, deleteUpload } from "@backend/lib/uploads/storage";
import { findOrCreateClientIdentity } from "./identity";
import {
  clientImportIdentityKeys,
  type ClientImportResult,
  type ClientImportRow,
} from "./import";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import {
  toClientDTO,
  type ClientDTO,
  type ClientListFilters,
  type ClientListResult,
} from "./types";
import type { ClientCreateInput, ClientUpdateInput } from "./validation";

export { toClientDTO };

const PAGE_SIZE = 20;
const TENANT_ID = "leadforge";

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

/**
 * Lista LEVE e limitada de clientes pra busca em selects que não podem
 * carregar todos os clientes do espaço de uma vez (PR10 — StartMeetingModal;
 * ver `listClientOptions` acima, que É a lista completa e não deve ganhar
 * mais usos novos, o sistema já apresenta lentidão com listas grandes
 * carregadas de uma vez). `q` filtra por razão social; sem `q`, retorna os
 * mais recentes até o limite — nunca a tabela inteira.
 */
export async function listClientOptionsSearch(
  q: string | undefined,
  limit = 25,
): Promise<{ id: string; companyName: string }[]> {
  // Hotfix pós-#290 (P1): esta função é NOVA do PR10 e não pode nascer com o
  // mesmo debt do `TENANT_ID` hardcoded do resto do módulo (só ela é
  // corrigida aqui — o restante de clientes/repository.ts fica com o debt
  // antigo registrado separadamente, fora de escopo deste hotfix).
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  return prisma.client.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(q?.trim()
        ? { companyName: { contains: q.trim(), mode: "insensitive" } }
        : {}),
    },
    select: { id: true, companyName: true },
    orderBy: { companyName: "asc" },
    take: Math.min(Math.max(limit, 1), 30),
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

/**
 * Importa clientes em massa. Pula linha se CPF/CNPJ, e-mail ou telefone
 * (WhatsApp/`phone`) já existir no espaço — ou se repetir na própria planilha.
 * Não atualiza cadastro existente.
 */
export async function importClients(
  rows: ClientImportRow[],
  userId?: string,
): Promise<ClientImportResult> {
  const space = await getActiveSpaceId();
  let created = 0;
  let skipped = 0;
  const errors: string[] = [];
  const seenDocs = new Set<string>();
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();

  for (const row of rows) {
    const keys = clientImportIdentityKeys(row.data);
    let skipReason: string | null = null;

    if (keys.docDigits) {
      if (seenDocs.has(keys.docDigits)) {
        skipReason = "CPF/CNPJ duplicado na planilha";
      } else {
        const masked = maskCpfCnpj(keys.docDigits, row.data.personType);
        const existing = await prisma.client.findFirst({
          where: {
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
            cpfCnpj: masked,
          },
          select: { id: true },
        });
        if (existing) skipReason = "CPF/CNPJ já cadastrado";
      }
    }

    if (!skipReason && keys.email) {
      if (seenEmails.has(keys.email)) {
        skipReason = "E-mail duplicado na planilha";
      } else {
        const existing = await prisma.client.findFirst({
          where: {
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
            email: { equals: keys.email, mode: "insensitive" },
          },
          select: { id: true },
        });
        if (existing) skipReason = "E-mail já cadastrado";
      }
    }

    if (!skipReason && keys.phoneDigits) {
      if (seenPhones.has(keys.phoneDigits)) {
        skipReason = "Telefone duplicado na planilha";
      } else {
        const masked = maskPhone(keys.phoneDigits);
        const existing = await prisma.client.findFirst({
          where: {
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
            OR: [
              { whatsapp: masked },
              { phone: masked },
              { whatsapp: { contains: keys.phoneDigits } },
              { phone: { contains: keys.phoneDigits } },
            ],
          },
          select: { id: true },
        });
        if (existing) skipReason = "Telefone já cadastrado";
      }
    }

    if (skipReason) {
      skipped += 1;
      errors.push(`Linha ${row.line}: ${skipReason} — ignorada.`);
      continue;
    }

    try {
      await createClient(row.data, userId);
      created += 1;
      if (keys.docDigits) seenDocs.add(keys.docDigits);
      if (keys.email) seenEmails.add(keys.email);
      if (keys.phoneDigits) seenPhones.add(keys.phoneDigits);
    } catch (err) {
      skipped += 1;
      const message =
        err instanceof Error ? err.message : "Falha ao criar cliente";
      errors.push(`Linha ${row.line}: ${message}`);
    }
  }

  return { parsed: rows.length, created, skipped, errors };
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
 * Encontra ou cria um Client a partir de um formulário público (sem sessão —
 * `space` vem explícito do chamador, nunca de `getActiveSpaceId()`, que
 * depende de contexto de painel autenticado). Wrapper fino sobre o serviço
 * único de identidade (`./identity`) — mantido com este nome/assinatura
 * porque `/api/public/leads`, `/api/email/send` (tipo "contact") e
 * `sitePackages/leads.ts` já chamam por ele; a dedup real (CPF/CNPJ →
 * e-mail → WhatsApp, sem merge automático) vive só em
 * `findOrCreateClientIdentity` agora.
 */
export async function findOrCreatePublicClient(
  input: PublicClientInput,
): Promise<{ client: ClientDTO; created: boolean }> {
  return findOrCreateClientIdentity({
    tenantId: TENANT_ID,
    space: input.space ?? "marketing",
    nome: input.nome,
    personType: input.personType,
    cpfCnpj: input.cpfCnpj,
    email: input.email,
    whatsapp: input.whatsapp,
    segment: input.segment,
    notes: input.notes,
    origin: "findOrCreatePublicClient",
  });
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
