/**
 * Aprovação do planejamento técnico (antes do DEVELOPMENT).
 * Token: hash SHA-256 (padrão TicketApprovalToken). Token cru só no e-mail.
 */

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpace } from "@/lib/spaces/server";
import { getSpace, isSpaceId } from "@/lib/spaces/config";
import { sendAutomaticEmail } from "@/lib/email/automatic-delivery";
import { logCommercialEvent } from "@/lib/comercial/eventos";
import { logWarn } from "@/lib/observability/logger";
import { acquireProjectPlanLock } from "./repository";
import { projectPlanningApprovalEmail } from "./project-lifecycle-emails";
import {
  estimatePlanning,
  plannedTaskMinutesFor,
} from "./planning-lifecycle-repository";
import type { PlanningEstimate } from "./planning-finance";

const TTL_MS = 14 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

/**
 * Envia planejamento para aprovação do Client (ou libera internamente).
 * Sobe revision se já havia PENDING na mesma revision (nova solicitação).
 */
export async function requestPlanningApproval(
  projectPlanId: string,
  actorId?: string,
): Promise<{ approvalId: string; publicToken: string | null }> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  const result = await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    const plan = await tx.projectPlan.findFirst({
      where: {
        id: projectPlanId,
        tenantId,
        space: space.id,
        deletedAt: null,
      },
      include: {
        client: { select: { id: true, email: true, companyName: true } },
      },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");

    const stage = await tx.projectPlanStage.findFirst({
      where: {
        projectPlanId,
        deletedAt: null,
        status: { in: ["IN_PROGRESS", "PENDING"] },
      },
      orderBy: { position: "asc" },
      select: { code: true, status: true },
    });
    const currentCode =
      stage?.status === "IN_PROGRESS"
        ? stage.code
        : (
            await tx.projectPlanStage.findFirst({
              where: {
                projectPlanId,
                deletedAt: null,
                status: "IN_PROGRESS",
              },
              select: { code: true },
            })
          )?.code;
    if (currentCode && currentCode !== "PLANNING") {
      throw new ConflictError(
        "Envie a aprovação do planejamento somente na etapa de Planejamento.",
      );
    }

    // Estimativa congelada nesta revisão: é o valor que o Client aprova.
    // Mudar a Hora de Projeto depois não reescreve este snapshot.
    const estimate = await estimatePlanning(
      tx,
      { tenantId, space: space.id },
      plan,
      await plannedTaskMinutesFor(tx, {
        tenantId,
        space: space.id,
        projectPlanId,
      }),
    );

    const approval = await tx.projectPlanningApproval.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId,
        revision: plan.planningRevision,
        status: "PENDING",
        requestedById: actorId ?? null,
        internalRelease: !plan.clientId,
        snapshot: {
          clientId: plan.clientId,
          name: plan.name,
          objective: plan.objective,
          problemStatement: plan.problemStatement,
          scopeIn: plan.scopeIn,
          scopeOut: plan.scopeOut,
          complexity: plan.complexity,
          betaDays: plan.betaDays,
          warrantyDays: plan.warrantyDays,
          revision: plan.planningRevision,
          estimate: { ...estimate },
        },
      },
    });

    await tx.projectPlan.update({
      where: { id: projectPlanId },
      data: { planningApprovalStatus: "PENDING" },
    });

    let publicToken: string | null = null;
    if (plan.clientId && plan.client?.email?.trim()) {
      publicToken = crypto.randomBytes(32).toString("hex");
      await tx.projectPlanningApprovalToken.create({
        data: {
          approvalId: approval.id,
          tokenHash: hashToken(publicToken),
          expiresAt: new Date(Date.now() + TTL_MS),
        },
      });
    } else if (!plan.clientId) {
      // Projeto interno: libera na hora (admin pediu).
      await tx.projectPlanningApproval.update({
        where: { id: approval.id },
        data: {
          status: "APPROVED",
          respondedAt: new Date(),
          internalRelease: true,
        },
      });
      await tx.projectPlan.update({
        where: { id: projectPlanId },
        data: { planningApprovalStatus: "APPROVED" },
      });
    }

    return {
      approvalId: approval.id,
      publicToken,
      clientEmail: plan.client?.email?.trim() ?? null,
      plan,
      estimate,
    };
  });

  if (result.publicToken && result.clientEmail) {
    try {
      const brandName = isSpaceId(space.id)
        ? getSpace(space.id).name
        : "LeadForge";
      const rendered = projectPlanningApprovalEmail({
        brandName,
        projectName: result.plan.name,
        approvalUrl: `${baseUrl()}/aprovar-planejamento/${result.publicToken}`,
        objective: result.plan.objective,
        estimate: result.estimate,
      });
      const outcome = await sendAutomaticEmail({
        eventKey: "project.planning_approval_requested",
        tenantId,
        space: space.id,
        idempotencyKey: `project.planning_approval_requested:${result.approvalId}`,
        eventOccurredAt: new Date(),
        clientId: result.plan.clientId,
        to: result.clientEmail,
        subject: rendered.subject,
        html: rendered.html,
        recipientHint: result.plan.clientId
          ? {
              kind: "client_email" as const,
              clientId: result.plan.clientId,
            }
          : { kind: "fixed" as const, to: result.clientEmail },
      });
      if (outcome.kind === "FAILED") {
        throw new Error(outcome.error);
      }
      await logCommercialEvent({
        tenantId,
        space: space.id,
        type: "project.planning_approval_requested",
        message: "Aprovação do planejamento solicitada ao Client.",
        metadata: {
          projectPlanId,
          approvalId: result.approvalId,
          revision: String(result.plan.planningRevision),
        },
      });
    } catch (err) {
      await logWarn({
        scope: "planejamentos",
        action: "planning-approval-email",
        message: "Falha SMTP em planning approval — solicitação preservada.",
        error: err,
        metadata: { projectPlanId, approvalId: result.approvalId },
      });
    }
  }

  return {
    approvalId: result.approvalId,
    publicToken: null, // nunca devolver token cru à API do painel
  };
}

export type PlanningApprovalPreview =
  | {
      state: "OPEN";
      brandName: string;
      projectName: string;
      revision: number;
      /** Null em solicitações anteriores ao snapshot da estimativa. */
      estimate: PlanningEstimate | null;
    }
  | { state: "UNAVAILABLE" };

function snapshotEstimate(snapshot: unknown): PlanningEstimate | null {
  const e = (snapshot as { estimate?: Partial<PlanningEstimate> } | null)
    ?.estimate;
  if (!e || typeof e.plannedMinutes !== "number") return null;
  return e as PlanningEstimate;
}

/**
 * O que a página pública mostra: SÓ o snapshot congelado no envio, nunca um
 * recálculo. Sem distinguir inválido/usado/expirado/respondido (não vaza
 * estado a quem só tem um token qualquer). Não consome o token.
 */
export async function getPlanningApprovalPreview(
  token: string,
): Promise<PlanningApprovalPreview> {
  if (!/^[a-f0-9]{64}$/.test(token)) return { state: "UNAVAILABLE" };
  const row = await prisma.projectPlanningApprovalToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      usedAt: true,
      expiresAt: true,
      approval: {
        select: { space: true, status: true, revision: true, snapshot: true },
      },
    },
  });
  if (
    !row ||
    row.usedAt ||
    row.expiresAt.getTime() < Date.now() ||
    row.approval.status !== "PENDING"
  ) {
    return { state: "UNAVAILABLE" };
  }
  const snapshot = row.approval.snapshot as { name?: string } | null;
  return {
    state: "OPEN",
    brandName: isSpaceId(row.approval.space)
      ? getSpace(row.approval.space).name
      : "LeadForge",
    projectName: snapshot?.name ?? "Projeto",
    revision: row.approval.revision,
    estimate: snapshotEstimate(row.approval.snapshot),
  };
}

export async function respondPlanningApproval(input: {
  token: string;
  decision: "APPROVE" | "REQUEST_CHANGES";
  comment?: string | null;
}): Promise<{ projectPlanId: string; status: string }> {
  const tokenHash = hashToken(input.token);
  if (input.decision === "REQUEST_CHANGES" && !input.comment?.trim()) {
    throw new BadRequestError(
      "Informe um comentário ao solicitar ajustes no planejamento.",
    );
  }

  return prisma.$transaction(async (tx) => {
    const row = await tx.projectPlanningApprovalToken.findUnique({
      where: { tokenHash },
      include: {
        approval: { include: { projectPlan: true } },
      },
    });
    if (!row || row.usedAt) {
      throw new NotFoundError("Link de aprovação inválido ou já utilizado.");
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new ConflictError("Link de aprovação expirado.");
    }
    const approval = row.approval;
    await acquireProjectPlanLock(
      tx,
      approval.projectPlan.tenantId,
      approval.projectPlanId,
    );
    // Relido SOB o lock: a revision/status do include acima pode ter mudado
    // por uma alteração material concorrente.
    const plan = await tx.projectPlan.findFirst({
      where: {
        id: approval.projectPlanId,
        tenantId: approval.tenantId,
        space: approval.space,
        deletedAt: null,
      },
    });
    if (!plan) {
      throw new NotFoundError("Link de aprovação inválido ou já utilizado.");
    }
    // Reenvio cria outra solicitação: o link anterior deixa de valer, mesmo
    // na mesma revision.
    const newer = await tx.projectPlanningApproval.findFirst({
      where: {
        projectPlanId: plan.id,
        requestedAt: { gt: approval.requestedAt },
      },
      select: { id: true },
    });
    if (newer) {
      throw new ConflictError(
        "Este link foi substituído por uma solicitação mais recente.",
      );
    }

    // O link foi emitido para o Client da época; trocado o Client, quem
    // responde já não é o destinatário. Snapshot antigo sem o campo: ignora.
    const snapshot = approval.snapshot as { clientId?: string | null } | null;
    if (
      snapshot &&
      snapshot.clientId !== undefined &&
      snapshot.clientId !== plan.clientId
    ) {
      throw new ConflictError(
        "O cliente deste projeto mudou depois do envio — solicite um novo link.",
      );
    }

    if (approval.revision !== plan.planningRevision) {
      throw new ConflictError(
        "Este planejamento foi alterado depois do envio — solicite um novo link.",
      );
    }
    if (approval.status !== "PENDING") {
      throw new ConflictError("Esta solicitação já foi respondida.");
    }

    const consumed = await tx.projectPlanningApprovalToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new ConflictError("Link de aprovação já utilizado.");
    }

    const status =
      input.decision === "APPROVE" ? "APPROVED" : "CHANGES_REQUESTED";
    await tx.projectPlanningApproval.update({
      where: { id: approval.id },
      data: {
        status,
        respondedAt: new Date(),
        clientComment:
          input.decision === "REQUEST_CHANGES" ? input.comment!.trim() : null,
      },
    });
    await tx.projectPlan.update({
      where: { id: plan.id },
      data: { planningApprovalStatus: status },
    });

    return { projectPlanId: plan.id, status };
  });
}
