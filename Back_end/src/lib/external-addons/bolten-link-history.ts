/**
 * Períodos em que o cliente esteve VINCULADO a uma conta de um provider (PR
 * 4D.2; genérico por plataforma desde o 5B.2.1 — o Bolten é um caso).
 *
 * Fonte: `ClientIntegrationLinkEvent`, histórico append-only gravado a cada
 * vincular / desvincular / trocar de conta (`integracoes/bolten-link`, PROVISION
 * do framework). A linha de `ClientIntegration` NÃO serve: é uma por cliente e
 * é reaproveitada, então um desvínculo seguido de novo vínculo apagaria o
 * intervalo sem vínculo.
 *
 * Antes de o histórico existir não há evento, e este módulo NÃO inventa
 * histórico: usa a melhor evidência (as datas da própria linha) e marca a
 * janela como `estimated`. Daqui para frente tudo vem de evento.
 */

import type { IntegrationPlatform, PrismaClient, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { AccrualWindow } from "./bolten-cost-accrual";

type Db = PrismaClient | Prisma.TransactionClient;

export interface LinkEventInput {
  kind: "LINKED" | "UNLINKED";
  externalId: string;
  occurredAt: Date;
}

/** Linha de `ClientIntegration` do cliente (a única evidência pré-histórico). */
export interface LinkRowEvidence {
  externalId: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

export interface LinkWindow extends AccrualWindow {
  projectId: string | null;
  estimated: boolean;
}

const KIND_ORDER = { UNLINKED: 0, LINKED: 1 } as const;

/**
 * Monta as janelas de vínculo de UM cliente.
 *
 * - Evento LINKED abre a janela do projeto; UNLINKED a fecha. Troca de projeto
 *   chega como UNLINKED(antigo) + LINKED(novo) no mesmo instante.
 * - UNLINKED sem LINKED anterior: o cliente já estava vinculado antes do
 *   histórico — a janela começa na `createdAt` da linha (estimada).
 * - Primeiro evento LINKED com a linha mais antiga que ele: o período entre a
 *   criação da linha e o evento é estimado (não se sabe se houve desvínculo).
 * - Sem nenhum evento: a própria linha, estimada.
 */
export function buildLinkWindows(
  events: readonly LinkEventInput[],
  row: LinkRowEvidence | null,
): LinkWindow[] {
  const sorted = [...events].sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
  );

  if (sorted.length === 0) {
    if (!row) return [];
    return [
      {
        startedAt: row.createdAt,
        endedAt: row.deletedAt,
        projectId: row.externalId,
        estimated: true,
      },
    ];
  }

  const windows: LinkWindow[] = [];
  const open = new Map<string, Date>();

  const first = sorted[0];
  if (row && first.kind === "LINKED" && row.createdAt < first.occurredAt) {
    windows.push({
      startedAt: row.createdAt,
      endedAt: first.occurredAt,
      projectId: null,
      estimated: true,
    });
  }

  for (const event of sorted) {
    if (event.kind === "LINKED") {
      if (!open.has(event.externalId))
        open.set(event.externalId, event.occurredAt);
      continue;
    }
    const startedAt = open.get(event.externalId);
    if (startedAt) {
      windows.push({
        startedAt,
        endedAt: event.occurredAt,
        projectId: event.externalId,
        estimated: false,
      });
      open.delete(event.externalId);
    } else if (row && row.createdAt < event.occurredAt) {
      // Já estava vinculado antes do histórico existir.
      windows.push({
        startedAt: row.createdAt,
        endedAt: event.occurredAt,
        projectId: event.externalId,
        estimated: true,
      });
    }
  }
  for (const [projectId, startedAt] of open) {
    windows.push({ startedAt, endedAt: null, projectId, estimated: false });
  }
  return windows;
}

/** Janelas de vínculo Bolten por cliente, de um tenant/espaço. SOMENTE LEITURA. */
export function loadBoltenLinkWindows(
  scope: { tenantId: string; space: string },
  clientIds: readonly string[],
  db: Db = prisma,
): Promise<Map<string, LinkWindow[]>> {
  return loadLinkWindows(scope, "BOLTEN", clientIds, db);
}

/**
 * Janelas de vínculo com a conta do provider `platform`, por cliente, de um
 * tenant/espaço. SOMENTE LEITURA; nada de outro tenant, espaço ou plataforma.
 */
export async function loadLinkWindows(
  scope: { tenantId: string; space: string },
  platform: IntegrationPlatform,
  clientIds: readonly string[],
  db: Db = prisma,
): Promise<Map<string, LinkWindow[]>> {
  const result = new Map<string, LinkWindow[]>();
  if (clientIds.length === 0) return result;

  const [events, rows] = await Promise.all([
    db.clientIntegrationLinkEvent.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        platform,
        clientId: { in: [...clientIds] },
      },
      select: {
        clientId: true,
        kind: true,
        externalId: true,
        occurredAt: true,
      },
      orderBy: { occurredAt: "asc" },
    }),
    db.clientIntegration.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        platform,
        clientId: { in: [...clientIds] },
      },
      select: {
        clientId: true,
        externalId: true,
        createdAt: true,
        deletedAt: true,
      },
    }),
  ]);

  const eventsByClient = new Map<string, LinkEventInput[]>();
  for (const event of events) {
    const list = eventsByClient.get(event.clientId) ?? [];
    list.push({
      kind: event.kind,
      externalId: event.externalId,
      occurredAt: event.occurredAt,
    });
    eventsByClient.set(event.clientId, list);
  }
  const rowByClient = new Map(rows.map((row) => [row.clientId, row]));

  for (const clientId of clientIds) {
    const windows = buildLinkWindows(
      eventsByClient.get(clientId) ?? [],
      rowByClient.get(clientId) ?? null,
    );
    if (windows.length > 0) result.set(clientId, windows);
  }
  return result;
}
