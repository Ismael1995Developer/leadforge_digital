/**
 * Repositório de Tickets.
 *
 * createTicket é PÚBLICO (a rota /api/chamados chama sem sessão) e recebe o
 * espaço explicitamente — gera o número sequencial por espaço de forma atômica.
 * As demais operações (lista/triagem) rodam no painel e usam o espaço ativo do
 * cookie (getActiveSpaceId), com soft delete.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, Ticket } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getTicketForm } from "./form-config";
import type {
  TicketCreatedDTO,
  TicketDTO,
  TicketListFilters,
  TicketStats,
} from "./types";
import type { PublicTicketInput, UpdateTicketInput } from "./validation";

const TENANT_ID = "leadforge";

export function toTicketDTO(t: Ticket): TicketDTO {
  return {
    id: t.id,
    space: t.space,
    number: t.number,
    code: t.code,
    type: t.type,
    category: t.category,
    subject: t.subject,
    description: t.description,
    requesterName: t.requesterName,
    requesterEmail: t.requesterEmail,
    requesterPhone: t.requesterPhone,
    priority: t.priority,
    priorityRequested: t.priorityRequested,
    desiredDate: t.desiredDate ? t.desiredDate.toISOString() : null,
    cep: t.cep,
    address: t.address,
    addressNumber: t.addressNumber,
    complement: t.complement,
    neighborhood: t.neighborhood,
    city: t.city,
    state: t.state,
    consent: t.consent,
    consentAt: t.consentAt ? t.consentAt.toISOString() : null,
    status: t.status,
    internalNotes: t.internalNotes,
    source: t.source,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

/** Código exibível a partir do prefixo do espaço e do número sequencial. */
function buildCode(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

/**
 * Cria um chamado e devolve o registro completo (para o e-mail) + o DTO curto
 * de sucesso. O número é sequencial por espaço, gerado dentro de uma transação
 * para evitar colisão. `consentAt` é gravado quando o solicitante autoriza.
 */
export async function createTicket(
  input: PublicTicketInput,
  opts: { source?: "public" | "panel"; createdById?: string } = {},
): Promise<{ ticket: Ticket; created: TicketCreatedDTO }> {
  const cfg = getTicketForm(input.space);
  const prefix = cfg?.codePrefix ?? "OS";

  const subject =
    input.subject?.trim() ||
    [
      cfg ? cfg.types.find((x) => x.value === input.type)?.label : null,
      input.category
        ? cfg?.categories.find((x) => x.value === input.category)?.label
        : null,
    ]
      .filter(Boolean)
      .join(" · ") ||
    "Chamado";

  const ticket = await prisma.$transaction(async (tx) => {
    const last = await tx.ticket.findFirst({
      where: { tenantId: TENANT_ID, space: input.space },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    const number = (last?.number ?? 0) + 1;

    return tx.ticket.create({
      data: {
        tenantId: TENANT_ID,
        space: input.space,
        number,
        code: buildCode(prefix, number),
        type: input.type,
        category: input.category ?? null,
        subject,
        description: input.description ?? null,
        requesterName: input.requesterName,
        requesterEmail: input.requesterEmail,
        requesterPhone: input.requesterPhone ?? null,
        priority: input.priority,
        priorityRequested: input.priority,
        desiredDate: input.desiredDate
          ? new Date(`${input.desiredDate}T12:00:00`)
          : null,
        cep: input.cep ?? null,
        address: input.address ?? null,
        addressNumber: input.addressNumber ?? null,
        complement: input.complement ?? null,
        neighborhood: input.neighborhood ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
        consent: input.consent,
        consentAt: input.consent ? new Date() : null,
        source: opts.source ?? "public",
        createdById: opts.createdById ?? null,
      },
    });
  });

  return {
    ticket,
    created: { id: ticket.id, code: ticket.code, number: ticket.number },
  };
}

export async function listTickets(
  filters: TicketListFilters = {},
): Promise<TicketDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.TicketWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { code: { contains: q, mode: "insensitive" } },
      { subject: { contains: q, mode: "insensitive" } },
      { requesterName: { contains: q, mode: "insensitive" } },
      { requesterEmail: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.ticket.findMany({
    where,
    orderBy: { number: "desc" },
    take: 300,
  });
  return rows.map(toTicketDTO);
}

export async function getTicket(id: string): Promise<TicketDTO | null> {
  const space = await getActiveSpaceId();
  const t = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return t ? toTicketDTO(t) : null;
}

export async function updateTicket(
  id: string,
  input: UpdateTicketInput,
): Promise<TicketDTO> {
  const space = await getActiveSpaceId();
  const existing = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Chamado não encontrado");
  const t = await prisma.ticket.update({
    where: { id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.internalNotes !== undefined
        ? { internalNotes: input.internalNotes ?? null }
        : {}),
      ...(input.subject !== undefined
        ? { subject: input.subject ?? null }
        : {}),
    },
  });
  return toTicketDTO(t);
}

export async function softDeleteTicket(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const existing = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Chamado não encontrado");
  await prisma.ticket.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function getTicketStats(): Promise<TicketStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.ticket.groupBy({
    by: ["status"],
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    _count: { _all: true },
  });
  const count = (s: string) =>
    rows.find((r) => r.status === s)?._count._all ?? 0;
  const open = count("OPEN");
  const active = open + count("IN_PROGRESS") + count("WAITING");
  const resolved = count("RESOLVED") + count("CLOSED");
  const total = rows.reduce((sum, r) => sum + r._count._all, 0);
  return { total, open, active, resolved };
}
