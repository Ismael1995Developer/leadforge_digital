/**
 * Disparo interno de e-mails de projeto (Etapa 13B).
 * TO = equipe do Space (`resolveOpeningRecipients`) — nunca Client.
 * Idempotência via CommercialFlowEvent; claim antes do SMTP.
 * Falha SMTP nunca lança — operação principal já commitada.
 */

import { prisma } from "@backend/lib/prisma";
import { getSpace, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { logWarn } from "@backend/lib/observability/logger";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { resolveOpeningRecipients } from "@backend/lib/tickets/notification-config";
import type { EmailEventKey } from "@backend/lib/email/events";
import type { ProjectComplexity, ProjectPlanStageCode } from "@prisma/client";
import {
  isProjectStageNotifyCode,
  projectApprovedEmail,
  projectReviewRequestedEmail,
  projectStageCompletedEmail,
} from "./project-emails";

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

function projectPanelUrl(projectPlanId: string): string {
  return `${baseUrl()}/dashboard/planejamentos/${projectPlanId}`;
}

type ProjectFlowEventType =
  | "project.review_requested"
  | "project.approved"
  | "project.stage_completed"
  | "project.created"
  | "project.planning_approval_requested"
  | "project.documentation_generated";

async function findFlowEvent(input: {
  tenantId: string;
  space: string;
  type: ProjectFlowEventType;
  metadataFilter: Record<string, string>;
}): Promise<boolean> {
  const andFilters = Object.entries(input.metadataFilter).map(
    ([path, equals]) => ({
      metadata: { path: [path], equals },
    }),
  );
  const existing = await prisma.commercialFlowEvent.findFirst({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      type: input.type,
      AND: andFilters,
    },
    select: { id: true },
  });
  return Boolean(existing);
}

/** Grava o evento se ainda não existe; `false` = alguém já fez (idempotência). */
export async function claimFlowEvent(input: {
  tenantId: string;
  space: string;
  type: ProjectFlowEventType;
  message: string;
  metadata: Record<string, string>;
}): Promise<boolean> {
  if (
    await findFlowEvent({
      tenantId: input.tenantId,
      space: input.space,
      type: input.type,
      metadataFilter: input.metadata,
    })
  ) {
    return false;
  }
  await prisma.commercialFlowEvent.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      type: input.type,
      message: input.message,
      metadata: input.metadata,
    },
  });
  return true;
}

async function resolveTeamRecipients(
  tenantId: string,
  space: SpaceId,
): Promise<string[]> {
  const form = getTicketForm(space);
  const dest = await resolveOpeningRecipients(tenantId, space, form);
  return dest.to;
}

async function dispatchProjectTeamEmail(input: {
  tenantId: string;
  space: SpaceId;
  eventKey: EmailEventKey;
  claimType: ProjectFlowEventType;
  claimMessage: string;
  claimMetadata: Record<string, string>;
  skipLogType?: "project.review_skipped";
  skipLogMessage?: string;
  subject: string;
  html: string;
  warnAction: string;
  warnMessage: string;
  failureMetadata: Record<string, string>;
}): Promise<void> {
  try {
    const to = await resolveTeamRecipients(input.tenantId, input.space);
    if (to.length === 0) {
      if (input.skipLogType) {
        await logCommercialEvent({
          tenantId: input.tenantId,
          space: input.space,
          type: input.skipLogType,
          message:
            input.skipLogMessage ??
            "E-mail de projeto não enviado: sem destinatário interno.",
          metadata: input.failureMetadata,
        });
      }
      return;
    }

    const claimed = await claimFlowEvent({
      tenantId: input.tenantId,
      space: input.space,
      type: input.claimType,
      message: input.claimMessage,
      metadata: input.claimMetadata,
    });
    if (!claimed) return;

    const dispatch = await resolveEmailDispatch({
      eventKey: input.eventKey,
      tenantId: input.tenantId,
      space: input.space,
      to,
    });

    const sent = await sendEmail({
      to,
      subject: input.subject,
      html: input.html,
      ...(dispatch.senderProfile
        ? { senderProfile: dispatch.senderProfile }
        : {}),
      ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
    });

    if (!sent.success) {
      await logCommercialEvent({
        tenantId: input.tenantId,
        space: input.space,
        type: "project.email_failed",
        message: "Falha ao enviar e-mail interno de projeto (SMTP).",
        metadata: input.failureMetadata,
      });
      void logWarn({
        scope: "planejamentos",
        action: input.warnAction,
        message: input.warnMessage,
        tenantId: input.tenantId,
        space: input.space,
        metadata: input.failureMetadata,
      });
    }
  } catch (err) {
    try {
      await logCommercialEvent({
        tenantId: input.tenantId,
        space: input.space,
        type: "project.email_failed",
        message: "Falha inesperada no envio de e-mail interno de projeto.",
        metadata: input.failureMetadata,
      });
      void logWarn({
        scope: "planejamentos",
        action: input.warnAction,
        message: `${input.warnMessage} (exceção)`,
        tenantId: input.tenantId,
        space: input.space,
        error: err instanceof Error ? err : undefined,
        metadata: input.failureMetadata,
      });
    } catch {
      // Nunca propaga.
    }
  }
}

export async function notifyProjectReviewRequested(input: {
  tenantId: string;
  space: string;
  projectPlanId: string;
  projectName: string;
  reviewedAt: Date;
}): Promise<void> {
  const space: SpaceId = isSpaceId(input.space) ? input.space : "marketing";
  const reviewedAtIso = input.reviewedAt.toISOString();
  const brandName = getSpace(space).name;
  const rendered = projectReviewRequestedEmail({
    brandName,
    projectName: input.projectName,
    panelUrl: projectPanelUrl(input.projectPlanId),
  });

  await dispatchProjectTeamEmail({
    tenantId: input.tenantId,
    space,
    eventKey: "project.review_requested",
    claimType: "project.review_requested",
    claimMessage: "E-mail de revisão de projeto claimado.",
    claimMetadata: {
      projectPlanId: input.projectPlanId,
      reviewedAt: reviewedAtIso,
    },
    skipLogType: "project.review_skipped",
    skipLogMessage:
      "Revisão de projeto: sem destinatário interno (configure abertura de OS).",
    subject: rendered.subject,
    html: rendered.html,
    warnAction: "project-review-email",
    warnMessage: "Falha SMTP em project.review_requested.",
    failureMetadata: { projectPlanId: input.projectPlanId },
  });
}

export async function notifyProjectApproved(input: {
  tenantId: string;
  space: string;
  projectPlanId: string;
  projectName: string;
}): Promise<void> {
  const space: SpaceId = isSpaceId(input.space) ? input.space : "marketing";
  const brandName = getSpace(space).name;
  const rendered = projectApprovedEmail({
    brandName,
    projectName: input.projectName,
    panelUrl: projectPanelUrl(input.projectPlanId),
  });

  await dispatchProjectTeamEmail({
    tenantId: input.tenantId,
    space,
    eventKey: "project.approved",
    claimType: "project.approved",
    claimMessage: "E-mail de aprovação de projeto claimado.",
    claimMetadata: { projectPlanId: input.projectPlanId },
    subject: rendered.subject,
    html: rendered.html,
    warnAction: "project-approved-email",
    warnMessage: "Falha SMTP em project.approved.",
    failureMetadata: { projectPlanId: input.projectPlanId },
  });
}

export async function notifyProjectStageCompleted(input: {
  tenantId: string;
  space: string;
  projectPlanId: string;
  projectName: string;
  stageCode: ProjectPlanStageCode;
  completedAt: Date;
}): Promise<void> {
  if (!isProjectStageNotifyCode(input.stageCode)) return;

  const space: SpaceId = isSpaceId(input.space) ? input.space : "marketing";
  const completedAtIso = input.completedAt.toISOString();
  const brandName = getSpace(space).name;
  const rendered = projectStageCompletedEmail({
    brandName,
    projectName: input.projectName,
    stageCode: input.stageCode,
    panelUrl: projectPanelUrl(input.projectPlanId),
  });

  await dispatchProjectTeamEmail({
    tenantId: input.tenantId,
    space,
    eventKey: "project.stage_completed",
    claimType: "project.stage_completed",
    claimMessage: "E-mail de etapa de projeto claimado.",
    claimMetadata: {
      projectPlanId: input.projectPlanId,
      stageCode: input.stageCode,
      completedAt: completedAtIso,
    },
    subject: rendered.subject,
    html: rendered.html,
    warnAction: "project-stage-email",
    warnMessage: "Falha SMTP em project.stage_completed.",
    failureMetadata: {
      projectPlanId: input.projectPlanId,
      stageCode: input.stageCode,
    },
  });
}

/** E-mail ao Client quando o projeto é criado (BACKLOG). Sem Client = no-op. */
export async function notifyProjectCreated(input: {
  tenantId: string;
  space: string;
  projectPlanId: string;
  projectName: string;
  objective?: string | null;
  complexity?: ProjectComplexity | null;
  openedAt?: Date;
  clientId?: string | null;
}): Promise<void> {
  if (!input.clientId) return;
  try {
    const client = await prisma.client.findFirst({
      where: {
        id: input.clientId,
        tenantId: input.tenantId,
        space: input.space,
        deletedAt: null,
      },
      select: { email: true, companyName: true },
    });
    const to = client?.email?.trim();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return;

    const claimed = await claimFlowEvent({
      tenantId: input.tenantId,
      space: input.space,
      type: "project.created" as ProjectFlowEventType,
      message: "E-mail de criação de projeto claimado.",
      metadata: { projectPlanId: input.projectPlanId },
    });
    if (!claimed) return;

    const space: SpaceId = isSpaceId(input.space) ? input.space : "marketing";
    const { projectCreatedEmail } = await import("./project-lifecycle-emails");
    // Sem link para o painel: o Client não tem acesso a ele.
    const rendered = projectCreatedEmail({
      brandName: getSpace(space).name,
      projectName: input.projectName,
      clientName: client?.companyName,
      objective: input.objective,
      complexity: input.complexity,
      openedAt: input.openedAt ?? new Date(),
    });
    const outcome = await sendAutomaticEmail({
      eventKey: "project.created",
      tenantId: input.tenantId,
      space: input.space,
      idempotencyKey: `project.created:${input.projectPlanId}`,
      eventOccurredAt: new Date(),
      clientId: input.clientId,
      to,
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: {
        kind: "client_email",
        clientId: input.clientId,
      },
    });
    if (outcome.kind === "FAILED") {
      await logWarn({
        scope: "planejamentos",
        action: "project-created-email",
        message: "Falha SMTP em project.created — projeto preservado.",
        tenantId: input.tenantId,
        space: input.space,
        metadata: { projectPlanId: input.projectPlanId },
      });
    }
  } catch (err) {
    await logWarn({
      scope: "planejamentos",
      action: "project-created-email",
      message: "Exceção em project.created — projeto preservado.",
      error: err,
      metadata: { projectPlanId: input.projectPlanId },
    }).catch(() => undefined);
  }
}
