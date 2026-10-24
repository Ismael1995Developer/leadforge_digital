/**
 * Documentação do projeto ao concluir o Beta: gera o PDF, arquiva na aba
 * Arquivos do espaço e envia ao Client com o PDF anexo.
 *
 * Roda DEPOIS do commit da conclusão (`completeProjectPlanStage`) e nunca
 * lança — a conclusão do Beta já valeu. Idempotente por conclusão do Beta:
 * claim `project.documentation_generated` antes de gerar, e o e-mail tem
 * chave própria na fila. Etapa que falha vira `project.documentation_failed`
 * na trilha (pendência registrada), sem desfazer o que já foi feito.
 *
 * Espaço sempre explícito (vem de quem concluiu o Beta): este código roda
 * fora da requisição e nunca pode cair no espaço padrão.
 */

import { prisma } from "@backend/lib/prisma";
import { createGeneratedSpaceFile } from "@backend/lib/arquivos/repository";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { logWarn } from "@backend/lib/observability/logger";
import { renderDocumentPdf } from "@backend/lib/relatorios/report-pdf";
import { getSpace, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { claimFlowEvent } from "./project-email-notify";
import {
  buildProjectDocumentation,
  projectDocumentationFileName,
  projectDocumentationTitle,
  type ProjectDocumentationSource,
} from "./project-documentation";
import { projectDocumentationEmail } from "./project-lifecycle-emails";
import { clientEmailIsValid } from "./planning-approval-rules";
import { warrantyWindow } from "./stage-flow";

type DeliveryStep = "load" | "pdf" | "archive" | "email";

export interface DeliverProjectDocumentationInput {
  tenantId: string;
  space: string;
  projectPlanId: string;
  betaCompletedAt: Date;
  actorId?: string | null;
  now?: Date;
}

interface LoadedProject {
  source: ProjectDocumentationSource;
  clientId: string | null;
  clientEmail: string | null;
}

async function loadProject(
  input: DeliverProjectDocumentationInput,
  space: SpaceId,
  now: Date,
): Promise<LoadedProject | null> {
  const plan = await prisma.projectPlan.findFirst({
    where: {
      id: input.projectPlanId,
      tenantId: input.tenantId,
      space,
      deletedAt: null,
    },
    select: {
      name: true,
      planningRevision: true,
      problemStatement: true,
      objective: true,
      description: true,
      scopeIn: true,
      scopeOut: true,
      executionStrategy: true,
      complexity: true,
      qaPlan: true,
      criticalPathSummary: true,
      startDate: true,
      endDate: true,
      betaActive: true,
      betaDays: true,
      warrantyDays: true,
      warrantyDaysSnapshot: true,
      clientId: true,
      client: {
        select: { companyName: true, email: true, deletedAt: true },
      },
      stages: {
        where: { deletedAt: null },
        select: {
          id: true,
          code: true,
          label: true,
          status: true,
          startedAt: true,
          completedAt: true,
        },
      },
      risks: {
        where: { deletedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          title: true,
          probability: true,
          impact: true,
          mitigation: true,
          contingencyPlan: true,
        },
      },
      dependencies: {
        where: { deletedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { type: true, name: true, critical: true },
      },
    },
  });
  if (!plan) return null;

  // Tarefa de chamado é correção/trabalho avulso, não o projeto planejado.
  const tasks = await prisma.task.findMany({
    where: {
      tenantId: input.tenantId,
      space,
      projectPlanId: input.projectPlanId,
      ticketId: null,
      deletedAt: null,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      title: true,
      description: true,
      outcome: true,
      status: true,
      projectPlanStageId: true,
      estimatedMinutes: true,
      isCritical: true,
      stageOutcome: true,
    },
  });

  const stageCode = new Map(plan.stages.map((s) => [s.id, s.code]));
  const doneStatuses = new Set(getSpace(space).board.doneStatuses);
  const client = plan.client && !plan.client.deletedAt ? plan.client : null;

  return {
    clientId: client ? plan.clientId : null,
    clientEmail: client?.email ?? null,
    source: {
      brandName: getSpace(space).name,
      clientName: client?.companyName ?? null,
      plan,
      stages: plan.stages,
      tasks: tasks.map((t) => ({
        title: t.title,
        description: t.description,
        outcome: t.outcome,
        status: t.status,
        done: doneStatuses.has(t.status),
        stageCode: t.projectPlanStageId
          ? (stageCode.get(t.projectPlanStageId) ?? null)
          : null,
        estimatedMinutes: t.estimatedMinutes,
        isCritical: t.isCritical,
        stageOutcome: t.stageOutcome,
      })),
      risks: plan.risks,
      dependencies: plan.dependencies,
      betaCompletedAt: input.betaCompletedAt,
      generatedAt: now,
    },
  };
}

async function registerFailure(
  input: DeliverProjectDocumentationInput,
  step: DeliveryStep,
  reason: string,
  error?: unknown,
): Promise<void> {
  const metadata = {
    projectPlanId: input.projectPlanId,
    betaCompletedAt: input.betaCompletedAt.toISOString(),
    step,
    reason,
  };
  try {
    await logCommercialEvent({
      tenantId: input.tenantId,
      space: input.space,
      type: "project.documentation_failed",
      message: "Documentação do projeto não foi concluída.",
      metadata,
    });
    await logWarn({
      scope: "planejamentos",
      action: "project-documentation",
      message: `Documentação do projeto: falha na etapa ${step} (${reason}).`,
      tenantId: input.tenantId,
      space: input.space,
      error: error instanceof Error ? error : undefined,
      metadata,
    });
  } catch {
    // Nunca propaga.
  }
}

export async function deliverProjectDocumentation(
  input: DeliverProjectDocumentationInput,
): Promise<void> {
  if (!isSpaceId(input.space)) {
    await registerFailure(input, "load", "invalid_space");
    return;
  }
  const space = input.space;
  const now = input.now ?? new Date();
  const betaCompletedAt = input.betaCompletedAt.toISOString();
  let step: DeliveryStep = "load";

  try {
    const claimed = await claimFlowEvent({
      tenantId: input.tenantId,
      space,
      type: "project.documentation_generated",
      message: "Documentação do projeto gerada ao concluir o Beta.",
      metadata: { projectPlanId: input.projectPlanId, betaCompletedAt },
    });
    if (!claimed) return;

    const loaded = await loadProject(input, space, now);
    if (!loaded) {
      await registerFailure(input, step, "project_not_found");
      return;
    }
    const { source } = loaded;

    step = "pdf";
    const bytes = await renderDocumentPdf(buildProjectDocumentation(source));
    const fileName = projectDocumentationFileName(
      source.plan.name,
      input.betaCompletedAt,
    );

    step = "archive";
    const archived = await createGeneratedSpaceFile({
      space,
      file: new File([new Uint8Array(bytes)], fileName, {
        type: "application/pdf",
      }),
      title: projectDocumentationTitle(source.plan.name),
      createdById: input.actorId ?? null,
    });

    // Projeto interno: o documento fica só na aba Arquivos.
    if (!loaded.clientId) return;

    step = "email";
    const to = loaded.clientEmail?.trim();
    if (!to || !clientEmailIsValid(to)) {
      await registerFailure(input, step, "client_email_missing");
      return;
    }

    const warrantyDays =
      source.plan.warrantyDaysSnapshot ?? source.plan.warrantyDays ?? 30;
    const warranty = warrantyWindow({
      betaCompletedAt: input.betaCompletedAt,
      warrantyDaysSnapshot: warrantyDays,
      now,
    });
    const rendered = projectDocumentationEmail({
      brandName: source.brandName,
      projectName: source.plan.name,
      clientName: source.clientName,
      betaCompletedAt: input.betaCompletedAt,
      warrantyDays,
      warrantyEndsAt: warranty?.endAt ?? input.betaCompletedAt,
      fileName: archived.file.fileName,
      timeZone: DEFAULT_TIMEZONE,
    });

    const outcome = await sendAutomaticEmail({
      eventKey: "project.documentation_delivered",
      tenantId: input.tenantId,
      space,
      idempotencyKey: `project.documentation:${input.projectPlanId}:${betaCompletedAt}`,
      eventOccurredAt: input.betaCompletedAt,
      clientId: loaded.clientId,
      to,
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: { kind: "client_email", clientId: loaded.clientId },
      attachments: [
        {
          filename: archived.file.fileName,
          uploadPath: archived.filePath,
          contentType: "application/pdf",
        },
      ],
      now,
    });
    if (outcome.kind === "FAILED") {
      await registerFailure(input, step, "smtp_failed");
    }
  } catch (err) {
    await registerFailure(input, step, "exception", err);
  }
}
