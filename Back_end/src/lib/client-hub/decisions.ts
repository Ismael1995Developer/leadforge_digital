import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { assertNotMaster } from "./actor";
import { resolveHubScope } from "./access";
import { HubError } from "./errors";
import type { DecisionBody } from "./validation";

export async function decideHubDelivery(input: {
  userId: string;
  body: DecisionBody;
  now?: Date;
}): Promise<{
  version: number;
  decision: DecisionBody["decision"];
  comment: string | null;
  createdAt: string;
}> {
  await assertNotMaster(input.userId, "aprova a entrega");
  const scope = await resolveHubScope(input.userId);
  if (!scope) {
    throw new HubError(
      "NOT_LINKED",
      "Esta conta não tem vínculo com um cliente da agência.",
      403,
    );
  }
  const comment = input.body.comment?.trim() ?? "";
  if (input.body.decision === "REQUEST_CHANGES" && comment.length === 0) {
    throw new HubError(
      "COMMENT_REQUIRED",
      "Peça os ajustes com um comentário.",
      400,
    );
  }

  const now = input.now ?? new Date();
  try {
    return await prisma.$transaction(async (tx) => {
      const lockKey = `project-plan:${scope.tenantId}:${input.body.projectId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
      const plan = await tx.projectPlan.findFirst({
        where: {
          id: input.body.projectId,
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: scope.clientId,
          deletedAt: null,
          cancelledAt: null,
          ticketPortalVisible: true,
        },
        select: { id: true, planningRevision: true },
      });
      if (!plan) {
        throw new HubError(
          "DELIVERY_NOT_FOUND",
          "Entrega não encontrada.",
          404,
        );
      }
      const existing = await tx.clientHubDecision.findUnique({
        where: {
          projectPlanId_version: {
            projectPlanId: plan.id,
            version: plan.planningRevision,
          },
        },
        select: { id: true },
      });
      if (existing) {
        throw new HubError(
          "ALREADY_DECIDED",
          "Esta versão já foi decidida.",
          409,
        );
      }
      const created = await tx.clientHubDecision.create({
        data: {
          projectPlanId: plan.id,
          organizationId: scope.organizationId,
          version: plan.planningRevision,
          decision: input.body.decision,
          comment: comment.length > 0 ? comment : null,
          actorId: scope.userId,
          createdAt: now,
        },
      });
      return {
        version: created.version,
        decision: input.body.decision,
        comment: created.comment,
        createdAt: created.createdAt.toISOString(),
      };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new HubError(
        "ALREADY_DECIDED",
        "Esta versão já foi decidida.",
        409,
      );
    }
    throw error;
  }
}
