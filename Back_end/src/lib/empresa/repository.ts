/**
 * Dados de contato da empresa (telefone, e-mail, cidade) — linha única por
 * tenant, usada na proposta comercial. Ver Back_end/src/lib/empresa/types.ts.
 *
 * Também é o dono do horário de funcionamento da empresa e das exceções de
 * calendário (Tickets 2C, etapa 3) — estende o MESMO registro/tabela em vez
 * de um segundo cadastro (correção arquitetural, 2026-09-21). Quem consome
 * isso do lado de Tickets é `Back_end/src/lib/tickets/calendar-repository.ts`, um
 * adaptador fino que nunca guarda dado próprio.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { EMPRESA } from "@backend/lib/site";
import { ConflictError } from "@backend/lib/api";
import type {
  BusinessHoursDTO,
  CalendarExceptionDTO,
  CompanyInfoDTO,
} from "./types";
import type {
  CreateCalendarExceptionInput,
  UpdateBusinessHoursInput,
  UpdateCompanyInfoInput,
} from "./validation";

const TENANT_ID = "leadforge";

/**
 * Cliente Prisma global OU o de uma transação em curso — mesmo padrão de
 * `Back_end/src/lib/notificacoes/repository.ts` e `crm/pipelines/repository.ts`.
 *
 * As duas LEITURAS de calendário aceitam o cliente porque a entrada na fila
 * (Tickets 2C, etapa 4) precisa ler janela e exceções DENTRO da transação
 * que congela o prazo: prazo e snapshot têm que contar a mesma história, e
 * uma leitura por fora da transação enxergaria outra versão do calendário.
 * As ESCRITAS continuam só no cliente global — ninguém grava calendário de
 * dentro de uma transação de chamado.
 */
type PrismaOrTx = typeof prisma | Prisma.TransactionClient;

const DEFAULTS: CompanyInfoDTO = {
  phone: EMPRESA.telefoneExibicao,
  email: EMPRESA.email,
  location: `${EMPRESA.endereco.cidade} - ${EMPRESA.endereco.estado}`,
  legalName: "",
  cpfCnpj: "",
  fullAddress: "",
};

/** Mesmos defaults que `TicketApproverConfig` já usava — só a FONTE muda. */
const BUSINESS_HOURS_DEFAULTS: BusinessHoursDTO = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

function toDTO(row: {
  phone: string;
  email: string;
  location: string;
  legalName: string;
  cpfCnpj: string;
  fullAddress: string;
}): CompanyInfoDTO {
  return {
    phone: row.phone,
    email: row.email,
    location: row.location,
    legalName: row.legalName,
    cpfCnpj: row.cpfCnpj,
    fullAddress: row.fullAddress,
  };
}

export async function getCompanyInfo(): Promise<CompanyInfoDTO> {
  const row = await prisma.companyInfo.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!row) return DEFAULTS;
  return toDTO(row);
}

export async function updateCompanyInfo(
  input: UpdateCompanyInfoInput,
): Promise<CompanyInfoDTO> {
  const row = await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
  });
  return toDTO(row);
}

// ---------------------------------------------------------------------------
// Horário de funcionamento da empresa (Tickets 2C, etapa 3)
// ---------------------------------------------------------------------------

function toBusinessHoursDTO(row: {
  businessDays: number[];
  businessStart: string;
  businessEnd: string;
  timezone: string;
}): BusinessHoursDTO {
  return {
    businessDays: row.businessDays,
    businessStart: row.businessStart,
    businessEnd: row.businessEnd,
    timezone: row.timezone,
  };
}

export async function getBusinessHours(
  client: PrismaOrTx = prisma,
): Promise<BusinessHoursDTO> {
  const row = await client.companyInfo.findUnique({
    where: { tenantId: TENANT_ID },
    select: {
      businessDays: true,
      businessStart: true,
      businessEnd: true,
      timezone: true,
    },
  });
  if (!row) return BUSINESS_HOURS_DEFAULTS;
  return toBusinessHoursDTO(row);
}

/**
 * Grava só os campos de horário — nunca telefone/e-mail/razão social/CNPJ,
 * mesmo que a linha ainda não exista (o `create` abaixo deixa os outros
 * campos nos defaults do schema, `@default("")`). Endpoint PRÓPRIO
 * (`requireTicketsOwner`, não o `requireTenantAdmin` do PATCH de
 * `/empresa`) é quem impede um admin comum de chegar até aqui — ver
 * `docs/tickets-2c-fila-sla.md`, seção 8.
 */
export async function updateBusinessHours(
  input: UpdateBusinessHoursInput,
): Promise<BusinessHoursDTO> {
  const row = await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
    select: {
      businessDays: true,
      businessStart: true,
      businessEnd: true,
      timezone: true,
    },
  });
  return toBusinessHoursDTO(row);
}

// ---------------------------------------------------------------------------
// Exceções do calendário da empresa (D7)
// ---------------------------------------------------------------------------

function toCalendarExceptionDTO(row: {
  id: string;
  date: string;
  kind: string;
  start: string | null;
  end: string | null;
  reason: string;
  createdById: string;
  createdAt: Date;
}): CalendarExceptionDTO {
  return {
    id: row.id,
    date: row.date,
    kind: row.kind as CalendarExceptionDTO["kind"],
    start: row.start,
    end: row.end,
    reason: row.reason,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listCalendarExceptions(
  client: PrismaOrTx = prisma,
): Promise<CalendarExceptionDTO[]> {
  const rows = await client.companyCalendarException.findMany({
    where: { tenantId: TENANT_ID },
    orderBy: { date: "asc" },
  });
  return rows.map(toCalendarExceptionDTO);
}

/**
 * `tenantId` sempre explícito (F2) — nunca um default silencioso. A
 * violação de `@@unique([tenantId, date])` vira `ConflictError` (409): já
 * existe exceção cadastrada para aquela data.
 */
export async function createCalendarException(
  input: CreateCalendarExceptionInput,
  createdById: string,
): Promise<CalendarExceptionDTO> {
  try {
    const row = await prisma.companyCalendarException.create({
      data: {
        tenantId: TENANT_ID,
        date: input.date,
        kind: input.kind,
        start: input.kind === "OPEN" ? (input.start ?? null) : null,
        end: input.kind === "OPEN" ? (input.end ?? null) : null,
        reason: input.reason,
        createdById,
      },
    });
    return toCalendarExceptionDTO(row);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ConflictError(
        "Já existe uma exceção cadastrada para esta data.",
      );
    }
    throw error;
  }
}

/**
 * Remoção FÍSICA, de propósito — não soft delete (ver comentário do model
 * `CompanyCalendarException` em `Back_end/database/schema.prisma`): um prazo já
 * congelado (`Ticket.slaStartDueAt`, etapa 4) é snapshot e não recalcula ao
 * excluir uma exceção depois. `tenantId` no `WHERE` além do `id`: nunca
 * apaga uma linha de outro tenant só porque alguém adivinhou o `id`.
 */
export async function deleteCalendarException(id: string): Promise<void> {
  await prisma.companyCalendarException.deleteMany({
    where: { id, tenantId: TENANT_ID },
  });
}
