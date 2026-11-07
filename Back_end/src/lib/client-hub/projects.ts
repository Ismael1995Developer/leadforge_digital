import { prisma } from "@backend/lib/prisma";
import { currentStage } from "@backend/lib/planejamentos/stage-flow";

/** Texto único quando o cliente não tem serviço ativo da agência. */
export const AGENCY_SERVICE_ABSENT =
  "Serviço da agência não faz parte do Free nem dos 90 dias.";

export interface ClientHubProjectView {
  id: string;
  name: string;
  status: string;
  stageCode: string | null;
  stageLabel: string | null;
  deadline: string;
  deliveryVisible: boolean;
  version: number;
}

export interface ClientHubProjectsView {
  projects: ClientHubProjectView[];
  emptyMessage: string | null;
}

/**
 * Leitura de teste. O chamador já escolheu tenant, espaço e cliente.
 * Não aceita organização SaaS e não grava vínculo.
 */
export async function listClientHubProjects(input: {
  tenantId: string;
  space: string;
  clientId: string;
}): Promise<ClientHubProjectsView> {
  const { tenantId, space, clientId } = input;
  const services = await prisma.contractedService.count({
    where: { tenantId, space, clientId, status: "ACTIVE", deletedAt: null },
  });
  if (services === 0) {
    return { projects: [], emptyMessage: AGENCY_SERVICE_ABSENT };
  }

  const rows = await prisma.projectPlan.findMany({
    where: { tenantId, space, clientId, deletedAt: null, cancelledAt: null },
    orderBy: { endDate: "asc" },
    select: {
      id: true,
      name: true,
      status: true,
      endDate: true,
      planningRevision: true,
      ticketPortalVisible: true,
      stages: {
        where: { deletedAt: null },
        select: { code: true, label: true, status: true, completedAt: true },
      },
    },
  });

  return {
    emptyMessage: null,
    projects: rows.map((row) => {
      const stage = currentStage(row.stages);
      const label = stage
        ? (row.stages.find((item) => item.code === stage.code)?.label ?? null)
        : null;
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        stageCode: stage?.code ?? null,
        stageLabel: label,
        deadline: row.endDate.toISOString(),
        deliveryVisible: row.ticketPortalVisible,
        version: row.planningRevision,
      };
    }),
  };
}
