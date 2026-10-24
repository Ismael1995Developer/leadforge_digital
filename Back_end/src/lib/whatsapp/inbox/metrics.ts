import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { resolveTenantIdForChannelAccount } from "@backend/lib/tenant/context";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { WaInboxMetrics } from "@backend/lib/whatsapp/types";

interface MetricRow {
  open: bigint;
  waiting: bigint;
  firstResponseSlaBreached: bigint;
  resolutionSlaBreached: bigint;
  averageFirstResponseMinutes: number | Prisma.Decimal | null;
  averageResolutionMinutes: number | Prisma.Decimal | null;
  reopened: bigint;
  total: bigint;
}

interface ProductivityRow {
  key: string;
  label: string;
  open: bigint;
  resolved: bigint;
  totalGroups: bigint;
}

function number(value: bigint | number | Prisma.Decimal | null): number {
  if (value == null) return 0;
  return Number(value);
}

export async function getInboxMetrics(input: {
  space: SpaceId;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
}): Promise<WaInboxMetrics> {
  const tenantId = await resolveTenantIdForChannelAccount(input.space);
  const to = input.to ?? new Date();
  const from = input.from ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1_000);
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, input.pageSize ?? 8));
  const offset = (page - 1) * pageSize;

  const [metricRows, productivityRows] = await Promise.all([
    prisma.$queryRaw<MetricRow[]>(Prisma.sql`
      SELECT
        COUNT(*) FILTER (WHERE "status" <> 'encerrado') AS "open",
        COUNT(*) FILTER (
          WHERE "status" IN ('novo', 'aguardando')
        ) AS "waiting",
        COUNT(*) FILTER (
          WHERE "firstResponseDueAt" IS NOT NULL
            AND COALESCE("firstResponseAt", CURRENT_TIMESTAMP) > "firstResponseDueAt"
        ) AS "firstResponseSlaBreached",
        COUNT(*) FILTER (
          WHERE "resolutionDueAt" IS NOT NULL
            AND COALESCE("closedAt", CURRENT_TIMESTAMP) > "resolutionDueAt"
        ) AS "resolutionSlaBreached",
        AVG(
          EXTRACT(EPOCH FROM ("firstResponseAt" - "firstInboundAt")) / 60
        ) FILTER (
          WHERE "firstInboundAt" IS NOT NULL AND "firstResponseAt" IS NOT NULL
        ) AS "averageFirstResponseMinutes",
        AVG(
          EXTRACT(EPOCH FROM ("closedAt" - "firstInboundAt")) / 60
        ) FILTER (
          WHERE "firstInboundAt" IS NOT NULL AND "closedAt" IS NOT NULL
        ) AS "averageResolutionMinutes",
        COUNT(*) FILTER (WHERE "reopenedCount" > 0) AS "reopened",
        COUNT(*) AS "total"
      FROM "WaInboxConversation"
      WHERE "tenantId" = ${tenantId}
        AND "space" = ${input.space}
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
    `),
    prisma.$queryRaw<ProductivityRow[]>(Prisma.sql`
      WITH productivity AS (
        SELECT
          'agent:' || COALESCE("assigneeId", 'unassigned') AS "key",
          'Atendente: ' || COALESCE(NULLIF("assigneeName", ''), 'Sem responsável') AS "label",
          COUNT(*) FILTER (WHERE "status" <> 'encerrado') AS "open",
          COUNT(*) FILTER (
            WHERE "closedAt" >= ${from} AND "closedAt" <= ${to}
          ) AS "resolved"
        FROM "WaInboxConversation"
        WHERE "tenantId" = ${tenantId} AND "space" = ${input.space}
        GROUP BY "assigneeId", "assigneeName"

        UNION ALL

        SELECT
          'department:' || "department" AS "key",
          'Fila: ' || "department" AS "label",
          COUNT(*) FILTER (WHERE "status" <> 'encerrado') AS "open",
          COUNT(*) FILTER (
            WHERE "closedAt" >= ${from} AND "closedAt" <= ${to}
          ) AS "resolved"
        FROM "WaInboxConversation"
        WHERE "tenantId" = ${tenantId} AND "space" = ${input.space}
        GROUP BY "department"
      )
      SELECT
        "key", "label", "open", "resolved",
        COUNT(*) OVER() AS "totalGroups"
      FROM productivity
      ORDER BY "resolved" DESC, "open" DESC, "label" ASC
      LIMIT ${pageSize} OFFSET ${offset}
    `),
  ]);

  const metrics = metricRows[0];
  const total = productivityRows[0]
    ? number(productivityRows[0].totalGroups)
    : 0;
  const conversationTotal = metrics ? number(metrics.total) : 0;
  const reopened = metrics ? number(metrics.reopened) : 0;

  return {
    open: metrics ? number(metrics.open) : 0,
    waiting: metrics ? number(metrics.waiting) : 0,
    firstResponseSlaBreached: metrics
      ? number(metrics.firstResponseSlaBreached)
      : 0,
    resolutionSlaBreached: metrics ? number(metrics.resolutionSlaBreached) : 0,
    averageFirstResponseMinutes:
      metrics?.averageFirstResponseMinutes == null
        ? null
        : number(metrics.averageFirstResponseMinutes),
    averageResolutionMinutes:
      metrics?.averageResolutionMinutes == null
        ? null
        : number(metrics.averageResolutionMinutes),
    reopenRate:
      conversationTotal > 0
        ? Math.round((reopened / conversationTotal) * 10_000) / 100
        : 0,
    productivity: productivityRows.map((row) => ({
      key: row.key,
      label: row.label,
      open: number(row.open),
      resolved: number(row.resolved),
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}
