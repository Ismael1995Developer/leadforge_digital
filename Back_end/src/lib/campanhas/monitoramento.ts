import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

const TENANT_ID = "leadforge";
const STALE_DAYS = 3;
const INTEGRATION_STALE_HOURS = 48;

export type AlertSeverity = "critical" | "warning" | "info";
export type OverallHealth = "healthy" | "warning" | "critical";

export interface CampaignAlert {
  campaignId: string;
  campaignName: string;
  platform: string;
  severity: AlertSeverity;
  reason: string;
  lastEntryDate: string | null;
  daysSilent: number;
}

export interface IntegrationHealth {
  platform: string;
  platformLabel: string;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  hoursSinceSync: number | null;
  healthy: boolean;
}

export interface MonitoringDTO {
  clientId: string;
  overall: OverallHealth;
  integrations: IntegrationHealth[];
  alerts: CampaignAlert[];
  staleDaysThreshold: number;
  checkedAt: string;
}

const PLATFORM_LABELS: Record<string, string> = {
  META_ADS: "Meta Ads",
  FACEBOOK_PAGE: "Facebook",
  INSTAGRAM: "Instagram",
  GOOGLE_BUSINESS: "Google Negócio",
  GOOGLE_ADS: "Google Ads",
  UMAMI: "Umami Analytics",
};

function hoursSince(date: Date | null): number | null {
  if (!date) return null;
  return Math.round((Date.now() - date.getTime()) / (1000 * 60 * 60));
}

function daysSince(date: Date | null): number {
  if (!date) return Infinity;
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
}

export async function getMonitoringHealth(
  clientId: string,
): Promise<MonitoringDTO> {
  const space = await getActiveSpaceId();

  const [integrations, campaigns] = await Promise.all([
    prisma.clientIntegration.findMany({
      where: { clientId, tenantId: TENANT_ID, space, deletedAt: null },
      orderBy: { platform: "asc" },
    }),
    prisma.adCampaign.findMany({
      where: {
        clientId,
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        OR: [{ active: true }, { lifecycle: "ACTIVE" }],
      },
      include: {
        entries: {
          orderBy: { date: "desc" },
          take: 1,
          select: { date: true },
        },
      },
    }),
  ]);

  const integrationHealth: IntegrationHealth[] = integrations.map((i) => {
    const hours = hoursSince(i.lastSyncAt);
    const healthy =
      i.status === "CONNECTED" &&
      hours !== null &&
      hours < INTEGRATION_STALE_HOURS;
    return {
      platform: i.platform,
      platformLabel: PLATFORM_LABELS[i.platform] ?? i.platform,
      status: i.status,
      lastSyncAt: i.lastSyncAt?.toISOString() ?? null,
      lastError: i.lastError,
      hoursSinceSync: hours,
      healthy,
    };
  });

  const alerts: CampaignAlert[] = [];
  const now = new Date();

  for (const c of campaigns) {
    const lastEntry = c.entries[0]?.date ?? null;
    const silent = lastEntry ? daysSince(lastEntry) : Infinity;

    if (silent > STALE_DAYS) {
      const severity: AlertSeverity =
        silent === Infinity ? "critical" : silent > 7 ? "critical" : "warning";
      alerts.push({
        campaignId: c.id,
        campaignName: c.name,
        platform: c.platform,
        severity,
        reason:
          silent === Infinity
            ? "Nenhuma métrica registrada — a automação N8N pode não estar configurada."
            : `Sem dados há ${silent} dias — última entrada em ${lastEntry!.toISOString().slice(0, 10)}.`,
        lastEntryDate: lastEntry?.toISOString().slice(0, 10) ?? null,
        daysSilent: silent === Infinity ? -1 : silent,
      });
    }
  }

  alerts.sort((a, b) => {
    const sevOrder = { critical: 0, warning: 1, info: 2 };
    return sevOrder[a.severity] - sevOrder[b.severity];
  });

  const hasCritical =
    alerts.some((a) => a.severity === "critical") ||
    integrationHealth.some((i) => i.status === "ERROR");
  const hasWarning =
    alerts.some((a) => a.severity === "warning") ||
    integrationHealth.some((i) => !i.healthy && i.status !== "DISABLED");

  const overall: OverallHealth = hasCritical
    ? "critical"
    : hasWarning
      ? "warning"
      : "healthy";

  return {
    clientId,
    overall,
    integrations: integrationHealth,
    alerts,
    staleDaysThreshold: STALE_DAYS,
    checkedAt: now.toISOString(),
  };
}
