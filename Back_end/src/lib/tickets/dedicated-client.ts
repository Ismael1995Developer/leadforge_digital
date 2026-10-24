/**
 * Cliente do chamado em espaço de cliente DEDICADO (`clientScope =
 * DEDICATED_CLIENT`, ex.: MyFamily).
 *
 * Num espaço dedicado a operação inteira atende uma empresa só, então o
 * portal não pede e-mail cadastrado (`requireRegisteredClient: false`) — e o
 * chamado nascia sem Client. Sem Client, as horas dele nunca entram no
 * fechamento mensal (`faturamento-horas/collect.ts` descarta como NO_CLIENT).
 *
 * Decisão do proprietário (2026-10-01): se o espaço dedicado tem EXATAMENTE
 * UM Client ATIVO, o chamado é dele. Zero ou dois ou mais = ambíguo, e falha
 * fechado (null) — nunca escolhemos "o primeiro". Mesma regra de status do
 * vínculo por e-mail cadastrado: só Client ATIVO, nunca removido.
 *
 * Usada na abertura (`createTicket`) e no backfill dos chamados antigos
 * (`scripts/backfill-ticket-dedicated-client.ts`).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";

type Db = typeof prisma | Prisma.TransactionClient;

export async function resolveDedicatedClientId(
  db: Db,
  tenantId: string,
  space: string,
): Promise<string | null> {
  if (!isSpaceId(space) || getSpace(space).clientScope !== "DEDICATED_CLIENT")
    return null;
  const clients = await db.client.findMany({
    where: { tenantId, space, status: "ACTIVE", deletedAt: null },
    select: { id: true },
    take: 2,
  });
  return clients.length === 1 ? clients[0].id : null;
}
