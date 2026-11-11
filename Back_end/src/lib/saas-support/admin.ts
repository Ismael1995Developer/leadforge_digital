/**
 * Lista de chamados do SaaS para a equipe da agência (Feature-019.8). Só
 * leitura, só Master (a borda exige). O atendimento em si acontece na fila de
 * Tickets que a equipe já usa; aqui só se acompanha de quem veio e o que parou.
 */

import type { PrismaClient } from "@prisma/client";

import {
  MAX_ATTEMPTS,
  supportStatusOf,
  type AdminSupportRequestDTO,
} from "./types";

const LIST_LIMIT = 100;

export async function listSupportRequestsAdmin(
  db: PrismaClient,
): Promise<AdminSupportRequestDTO[]> {
  const rows = await db.saasSupportRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: LIST_LIMIT,
    select: {
      id: true,
      category: true,
      subject: true,
      createdAt: true,
      attempts: true,
      ticketId: true,
      organization: { select: { id: true, name: true } },
      ticket: { select: { status: true, protocol: true, code: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    category: row.category,
    subject: row.subject,
    status: supportStatusOf(row.ticket?.status ?? null),
    protocol: row.ticket?.protocol ?? null,
    createdAt: row.createdAt.toISOString(),
    organizationId: row.organization.id,
    organizationName: row.organization.name,
    ticketCode: row.ticket?.code ?? null,
    stuck: row.ticketId === null && row.attempts >= MAX_ATTEMPTS,
  }));
}

/** Pedidos ainda sem desfecho: sem ticket ou com ticket em aberto. */
export async function countOpenSupportRequests(
  db: PrismaClient,
): Promise<number> {
  return db.saasSupportRequest.count({
    where: {
      OR: [
        { ticketId: null },
        {
          ticket: {
            status: { in: ["OPEN", "IN_QUEUE", "IN_PROGRESS", "WAITING"] },
          },
        },
      ],
    },
  });
}
