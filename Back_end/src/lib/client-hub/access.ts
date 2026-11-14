import { prisma } from "@backend/lib/prisma";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
  SIGNUP_PRODUCT_KEYS,
} from "../saas-signup/key";
import { assertNotMaster } from "./actor";
import { HubError } from "./errors";
import { AGENCY_SERVICE_ABSENT, listClientHubProjects } from "./projects";
import type { ClientHubProjectView } from "./projects";

export interface HubDecisionView {
  version: number;
  decision: "APPROVE" | "REQUEST_CHANGES";
  comment: string | null;
  createdAt: string;
}

export interface HubProjectCard extends ClientHubProjectView {
  progressPercent: number | null;
  decisions: HubDecisionView[];
}

export interface HubHome {
  linked: boolean;
  organizationName: string | null;
  clientName: string | null;
  canApprove: boolean;
  emptyMessage: string | null;
  projects: HubProjectCard[];
}

export interface HubScope {
  userId: string;
  organizationId: string;
  organizationName: string;
  clientId: string;
  clientName: string;
  tenantId: string;
  space: string;
}

export async function organizationIdForUser(
  userId: string,
): Promise<{ id: string; name: string } | null> {
  // Feature-032.3: quem se cadastrou pelo Legispro tem a provisão do outro
  // produto. O Flow vem primeiro (comportamento de sempre quando há os dois).
  const keys = SIGNUP_PRODUCT_KEYS.map((productKey) =>
    provisionIdempotencyKey(userId, productKey),
  );
  const provisions = await prisma.saasProvision.findMany({
    where: { idempotencyKey: { in: keys } },
    select: {
      idempotencyKey: true,
      organization: { select: { id: true, name: true } },
    },
  });
  const flowKey = provisionIdempotencyKey(userId, SIGNUP_PRODUCT_KEY);
  const provision =
    provisions.find((p) => p.idempotencyKey === flowKey) ?? provisions[0];
  return provision?.organization ?? null;
}

/**
 * Organização dona de um tenant (017.2, achado 15). O `tenantId` vem de quem
 * chama já resolvido no servidor (classificador); serve a qualquer membro, não
 * só ao titular da chave de provisão. Tenant sem organização devolve `null`.
 */
export async function organizationForTenant(
  tenantId: string,
): Promise<{ id: string; name: string } | null> {
  if (!tenantId) return null;
  return prisma.saasOrganization.findUnique({
    where: { tenantId },
    select: { id: true, name: true },
  });
}

/** Escopo do Hub. Ids vêm do vínculo aceito, nunca do corpo da requisição. */
export async function resolveHubScope(
  userId: string,
): Promise<HubScope | null> {
  const organization = await organizationIdForUser(userId);
  if (!organization) return null;
  const link = await prisma.clientHubLink.findUnique({
    where: { organizationId: organization.id },
    select: {
      clientId: true,
      tenantId: true,
      space: true,
      client: { select: { companyName: true, deletedAt: true } },
    },
  });
  if (!link || link.client.deletedAt) return null;
  return {
    userId,
    organizationId: organization.id,
    organizationName: organization.name,
    clientId: link.clientId,
    clientName: link.client.companyName,
    tenantId: link.tenantId,
    space: link.space,
  };
}

function progressPercent(stages: readonly { status: string }[]): number | null {
  if (stages.length === 0) return null;
  const done = stages.filter(
    (stage) => stage.status === "DONE" || stage.status === "SKIPPED",
  ).length;
  return Math.round((done / stages.length) * 100);
}

export async function loadHubHome(userId: string): Promise<HubHome> {
  let canApprove = false;
  try {
    await assertNotMaster(userId, "aprova a entrega");
    canApprove = true;
  } catch (error) {
    if (!(error instanceof HubError) || error.code !== "MASTER_BLOCKED") {
      throw error;
    }
  }

  const organization = await organizationIdForUser(userId);
  const scope = await resolveHubScope(userId);
  if (!scope) {
    return {
      linked: false,
      organizationName: organization?.name ?? null,
      clientName: null,
      canApprove: false,
      emptyMessage: AGENCY_SERVICE_ABSENT,
      projects: [],
    };
  }

  const listed = await listClientHubProjects({
    tenantId: scope.tenantId,
    space: scope.space,
    clientId: scope.clientId,
  });
  const ids = listed.projects.map((project) => project.id);
  const [stages, decisions] = await Promise.all([
    ids.length === 0
      ? Promise.resolve([])
      : prisma.projectPlanStage.findMany({
          where: {
            projectPlanId: { in: ids },
            tenantId: scope.tenantId,
            space: scope.space,
            deletedAt: null,
          },
          select: { projectPlanId: true, status: true },
        }),
    ids.length === 0
      ? Promise.resolve([])
      : prisma.clientHubDecision.findMany({
          where: {
            organizationId: scope.organizationId,
            projectPlanId: { in: ids },
          },
          orderBy: { createdAt: "asc" },
          select: {
            projectPlanId: true,
            version: true,
            decision: true,
            comment: true,
            createdAt: true,
          },
        }),
  ]);

  return {
    linked: true,
    organizationName: scope.organizationName,
    clientName: scope.clientName,
    canApprove,
    emptyMessage: listed.emptyMessage,
    projects: listed.projects.map((project) => ({
      ...project,
      progressPercent: progressPercent(
        stages.filter((stage) => stage.projectPlanId === project.id),
      ),
      decisions: decisions
        .filter((row) => row.projectPlanId === project.id)
        .map((row) => ({
          version: row.version,
          decision:
            row.decision === "REQUEST_CHANGES" ? "REQUEST_CHANGES" : "APPROVE",
          comment: row.comment,
          createdAt: row.createdAt.toISOString(),
        })),
    })),
  };
}
