/**
 * Metas de SLA da fila (D1) e capacidade de atendimento (D12) —
 * `TicketQueueSettings`. Tabela ISOLADA da Precifica, de propósito (D21,
 * decidido: não ampliar `PricingSettings` — ver F2 em
 * `docs/tickets-2c-fila-sla.md`). Uma linha por tenant, mesmo padrão de
 * singleton de `Back_end/src/lib/tickets/approver-config.ts`.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { TICKETS_TENANT_ID } from "./scope";
import type { SlaTargets } from "./queue";
import type { UpdateTicketQueueSettingsInput } from "./validation";

export interface TicketQueueSettingsDTO {
  slaUrgentBusinessDays: number;
  slaStandardBusinessDays: number;
  queueParallelism: number;
}

/** D1/D12: os mesmos valores decididos no planejamento. */
const DEFAULTS: TicketQueueSettingsDTO = {
  slaUrgentBusinessDays: 1,
  slaStandardBusinessDays: 3,
  queueParallelism: 1,
};

function toDTO(row: {
  slaUrgentBusinessDays: number;
  slaStandardBusinessDays: number;
  queueParallelism: number;
}): TicketQueueSettingsDTO {
  return {
    slaUrgentBusinessDays: row.slaUrgentBusinessDays,
    slaStandardBusinessDays: row.slaStandardBusinessDays,
    queueParallelism: row.queueParallelism,
  };
}

/**
 * `client` aceita o cliente de uma transação em curso: a entrada na fila
 * (etapa 4) lê as metas DENTRO da transação que congela o prazo, junto com o
 * calendário, para as duas leituras contarem a mesma história.
 */
export async function getTicketQueueSettings(
  client: typeof prisma | Prisma.TransactionClient = prisma,
): Promise<TicketQueueSettingsDTO> {
  const row = await client.ticketQueueSettings.findUnique({
    where: { tenantId: TICKETS_TENANT_ID },
  });
  if (!row) return DEFAULTS;
  return toDTO(row);
}

/** Converte para o formato que `Back_end/src/lib/tickets/queue.ts` (puro) consome —
 *  `computeSlaStartDueAt`/`reclassifySlaDeadline` nunca leem Prisma direto. */
export function toSlaTargets(settings: TicketQueueSettingsDTO): SlaTargets {
  return {
    urgentBusinessDays: settings.slaUrgentBusinessDays,
    standardBusinessDays: settings.slaStandardBusinessDays,
  };
}

/**
 * Grava as metas — rota PRÓPRIA de Tickets (`requireTicketsOwner`), nunca
 * `/api/painel/precifica/settings`: é assim que a 2C evita repetir o
 * defeito de classe F2 (config gravada num tenant que a triagem não lê).
 */
export async function updateTicketQueueSettings(
  input: UpdateTicketQueueSettingsInput,
): Promise<TicketQueueSettingsDTO> {
  const row = await prisma.ticketQueueSettings.upsert({
    where: { tenantId: TICKETS_TENANT_ID },
    create: { tenantId: TICKETS_TENANT_ID, ...input },
    update: input,
  });
  return toDTO(row);
}
