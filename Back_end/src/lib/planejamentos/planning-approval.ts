/**
 * Aprovação do planejamento técnico (antes do DEVELOPMENT). Com Client, a
 * aprovação dele é o único caminho PLANNING → DEVELOPMENT.
 * Token: hash SHA-256 (padrão TicketApprovalToken). Token cru só no e-mail.
 */

import crypto from "crypto";
import type { Prisma, ProjectPlanStageCode } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { logWarn } from "@backend/lib/observability/logger";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import {
  acquireProjectPlanLock,
  completeProjectPlanStageInTx,
} from "./repository";
import { PROJECT_CANCELLED_MESSAGE, currentStage } from "./stage-flow";
import {
  PLANNING_APPROVAL_STAGE_CHANGED_MESSAGE,
  PLANNING_APPROVAL_TRANSITION_FAILED_MESSAGE,
  PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
  PLANNING_CLIENT_REQUIRED_MESSAGE,
  PLANNING_INTERNAL_RELEASE_HAS_CLIENT_MESSAGE,
  approvalSnapshotClientMatches,
  clientEmailIsValid,
  planningApprovalResendBlock,
  planningApprovalResendBlockedMessage,
  type PlanningApprovalEmailOutcome,
} from "./planning-approval-rules";
import { projectPlanningApprovalEmail } from "./project-lifecycle-emails";
import {
  estimatePlanning,
  plannedTaskMinutesFor,
} from "./planning-lifecycle-repository";
import {
  PROJECT_RATE_REQUIRED_MESSAGE,
  requiresProjectRate,
} from "./planning-finance";
import {
  buildPlanningApprovalSnapshot,
  planningApprovalDocumentFromSnapshot,
  type PlanningApprovalDocument,
} from "./planning-approval-document";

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
 * Última solicitação enviada ao Client e o desfecho do e-mail dela. O e-mail
 * de aprovação sai direto (IMMEDIATE_ALLOWED, sem linha na fila): o desfecho
 * é o evento da trilha gravado depois do SMTP — `requested` = saiu,
 * `email_failed` = não saiu, nenhum = ainda saindo (ou se perdeu).
 */
async function lastClientRequest(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  projectPlanId: string,
) {
  const last = await tx.projectPlanningApproval.findFirst({
    where: { tenantId, space, projectPlanId, internalRelease: false },
    orderBy: { requestedAt: "desc" },
    select: { id: true, revision: true, status: true, requestedAt: true },
  });
  if (!last) return null;
  const events = await tx.commercialFlowEvent.findMany({
    where: {
      tenantId,
      space,
      type: {
        in: ["project.planning_approval_requested", "project.email_failed"],
      },
      createdAt: { gte: last.requestedAt },
      metadata: { path: ["approvalId"], equals: last.id },
    },
    select: { type: true },
  });
  const email: PlanningApprovalEmailOutcome = events.some(
    (e) => e.type === "project.planning_approval_requested",
  )
    ? "SENT"
    : events.length > 0
      ? "FAILED"
      : "UNKNOWN";
  return { ...last, email };
}

/**
 * Envia planejamento para aprovação do Client — ou, só quando pedido de forma
 * explícita (`internalRelease`), libera projeto INTERNO (sem Client).
 *
 * Decisão do dono (2026-10-09): o envio normal nunca aprova sozinho. Sem
 * Client vinculado ele recusa; a liberação sem cliente é outra ação, e é
 * recusada em projeto que tem Client.
 *
 * Sobe revision se já havia PENDING na mesma revision (nova solicitação).
 * Client sem e-mail válido: recusa antes de gravar qualquer coisa.
 * Reenvio da mesma revisão sem resposta: só 24 h depois do último envio que
 * saiu (`planningApprovalResendBlock`); falha de e-mail libera na hora.
 * Falha SMTP: a solicitação fica PENDING e o projeto segue em PLANNING, sem
 * avanço manual — a operação é reenviar (nova solicitação, novo link).
 */
export async function requestPlanningApproval(
  projectPlanId: string,
  actorId?: string,
  opts: { internalRelease?: boolean } = {},
): Promise<{
  approvalId: string;
  publicToken: string | null;
  /** O link saiu para o Client? `null` = projeto interno (sem e-mail). */
  emailSent: boolean | null;
}> {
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
        risks: {
          where: { tenantId, space: space.id, deletedAt: null },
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
          where: { tenantId, space: space.id, deletedAt: null },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          select: { type: true, name: true, critical: true },
        },
      },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    if (plan.cancelledAt) throw new ConflictError(PROJECT_CANCELLED_MESSAGE);
    if (opts.internalRelease && plan.clientId) {
      throw new ConflictError(PLANNING_INTERNAL_RELEASE_HAS_CLIENT_MESSAGE);
    }
    if (!opts.internalRelease && !plan.clientId) {
      throw new BadRequestError(PLANNING_CLIENT_REQUIRED_MESSAGE);
    }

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
    // Com Client a aprovação inicia o DEVELOPMENT: sem etapa PLANNING em
    // andamento, o link levaria a uma aprovação impossível de concluir.
    if (
      plan.clientId
        ? currentCode !== "PLANNING"
        : currentCode && currentCode !== "PLANNING"
    ) {
      throw new ConflictError(
        "Envie a aprovação do planejamento somente na etapa de Planejamento.",
      );
    }
    if (plan.clientId && !clientEmailIsValid(plan.client?.email)) {
      throw new BadRequestError(PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE);
    }
    if (plan.clientId) {
      const now = new Date();
      const block = planningApprovalResendBlock({
        now,
        currentRevision: plan.planningRevision,
        last: await lastClientRequest(tx, tenantId, space.id, projectPlanId),
      });
      if (block) {
        throw new ConflictError(
          planningApprovalResendBlockedMessage(block, now),
        );
      }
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
    if (requiresProjectRate(estimate)) {
      throw new BadRequestError(PROJECT_RATE_REQUIRED_MESSAGE);
    }

    const tasks = await tx.task.findMany({
      where: {
        projectPlanId,
        tenantId,
        space: space.id,
        deletedAt: null,
        ticketId: null,
      },
      orderBy: { createdAt: "asc" },
      select: { title: true, estimatedMinutes: true, isCritical: true },
    });
    const snapshot = buildPlanningApprovalSnapshot({
      plan,
      estimate,
      tasks,
      risks: plan.risks,
      dependencies: plan.dependencies,
    });

    const approval = await tx.projectPlanningApproval.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId,
        revision: plan.planningRevision,
        status: "PENDING",
        requestedById: actorId ?? null,
        internalRelease: !plan.clientId,
        snapshot: snapshot as unknown as Prisma.InputJsonObject,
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
      snapshot,
    };
  });

  let emailSent = false;
  if (result.publicToken && result.clientEmail) {
    try {
      const brandName = isSpaceId(space.id)
        ? getSpace(space.id).name
        : "LeadForge";
      const rendered = projectPlanningApprovalEmail({
        brandName,
        approvalUrl: `${baseUrl()}/aprovar-planejamento/${result.publicToken}`,
        document: planningApprovalDocumentFromSnapshot(result.snapshot, {
          revision: result.plan.planningRevision,
        }),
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
      // SKIPPED também não chegou ao Client: conta como falha (reenvio livre).
      if (outcome.kind === "FAILED" || outcome.kind === "SKIPPED") {
        throw new Error(
          outcome.kind === "FAILED" ? outcome.error : outcome.reason,
        );
      }
      emailSent = true;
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
      // O desfecho na trilha é o que libera o reenvio imediato.
      await logCommercialEvent({
        tenantId,
        space: space.id,
        type: "project.email_failed",
        message: "Falha ao enviar o link de aprovação do planejamento.",
        metadata: {
          projectPlanId,
          approvalId: result.approvalId,
          revision: String(result.plan.planningRevision),
        },
      });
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
    emailSent: result.plan.clientId ? emailSent : null,
  };
}

export type PlanningApprovalPreview =
  | {
      state: "OPEN";
      brandName: string;
      /** Mesmo documento do e-mail. Snapshot antigo = seções ausentes. */
      document: PlanningApprovalDocument;
    }
  | { state: "UNAVAILABLE" };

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
  return {
    state: "OPEN",
    brandName: isSpaceId(row.approval.space)
      ? getSpace(row.approval.space).name
      : "LeadForge",
    document: planningApprovalDocumentFromSnapshot(row.approval.snapshot, {
      revision: row.approval.revision,
    }),
  };
}

/**
 * "Cliente visualizou": grava a PRIMEIRA abertura da página pública de um
 * link válido (aberto, não usado, não expirado). Reabrir não muda a data.
 * Mede a página, não o e-mail — abertura de e-mail não é confiável (o
 * provedor carrega a imagem sozinho, ou bloqueia). Ressalva: filtro de
 * segurança de e-mail corporativo pode abrir o link antes da pessoa.
 *
 * Best-effort: falhar aqui nunca derruba a página do Client.
 */
export async function recordPlanningApprovalView(
  token: string,
  now: Date = new Date(),
): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  try {
    const row = await prisma.projectPlanningApprovalToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        usedAt: true,
        expiresAt: true,
        approval: { select: { id: true, status: true } },
      },
    });
    if (
      !row ||
      row.usedAt ||
      row.expiresAt.getTime() < now.getTime() ||
      row.approval.status !== "PENDING"
    ) {
      return;
    }
    await prisma.projectPlanningApproval.updateMany({
      where: { id: row.approval.id, viewedAt: null },
      data: { viewedAt: now },
    });
  } catch (err) {
    await logWarn({
      scope: "planejamentos",
      action: "planning-approval-viewed",
      message: "Não foi possível registrar a visualização do link.",
      error: err,
    });
  }
}

/** Falha ao iniciar o DEVELOPMENT dentro da aprovação — derruba a transação. */
class PlanningApprovalTransitionError extends Error {
  constructor(
    readonly projectPlanId: string,
    readonly original: unknown,
  ) {
    super("planning approval transition failed");
  }
}

/**
 * Resposta do Client. APPROVE é uma transação só: grava a aprovação, consome
 * o token, conclui o PLANNING e inicia o DEVELOPMENT pelo motor oficial
 * (`completeProjectPlanStageInTx`). Qualquer falha desfaz tudo — nunca fica
 * APPROVED parado em PLANNING. REQUEST_CHANGES mantém o projeto em PLANNING.
 */
export async function respondPlanningApproval(input: {
  token: string;
  decision: "APPROVE" | "REQUEST_CHANGES";
  comment?: string | null;
}): Promise<{
  projectPlanId: string;
  status: string;
  currentStage: ProjectPlanStageCode | null;
}> {
  const tokenHash = hashToken(input.token);
  if (input.decision === "REQUEST_CHANGES" && !input.comment?.trim()) {
    throw new BadRequestError(
      "Informe um comentário ao solicitar ajustes no planejamento.",
    );
  }

  try {
    return await respondInTransaction(tokenHash, input);
  } catch (err) {
    if (err instanceof PlanningApprovalTransitionError) {
      // Sem token nem dado do Client no log; o motivo real fica só aqui.
      await logWarn({
        scope: "planejamentos",
        action: "planning-approval-transition",
        message:
          "Aprovação do planejamento desfeita: o Desenvolvimento não pôde iniciar.",
        error: err.original,
        metadata: { projectPlanId: err.projectPlanId },
      });
      throw new ConflictError(PLANNING_APPROVAL_TRANSITION_FAILED_MESSAGE);
    }
    throw err;
  }
}

async function respondInTransaction(
  tokenHash: string,
  input: {
    decision: "APPROVE" | "REQUEST_CHANGES";
    comment?: string | null;
  },
) {
  const scopeFor = async (tenantId: string, spaceId: string) => ({
    tenantId,
    space: getSpace(spaceId),
    warrantyDefaultDays: (await getPricingSettings(spaceId, tenantId))
      .warrantyDefaultDays,
  });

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
    if (plan.cancelledAt) {
      throw new ConflictError(
        "Este projeto foi cancelado — o link de aprovação deixou de valer.",
      );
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
    // responde já não é o destinatário.
    if (!plan.clientId) {
      throw new ConflictError(
        "Este projeto não tem mais cliente vinculado — o link deixou de valer.",
      );
    }
    if (!approvalSnapshotClientMatches(approval.snapshot, plan.clientId)) {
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

    const stages = await tx.projectPlanStage.findMany({
      where: { projectPlanId: plan.id, deletedAt: null },
      select: { code: true, status: true, completedAt: true },
    });
    if (currentStage(stages)?.code !== "PLANNING") {
      throw new ConflictError(PLANNING_APPROVAL_STAGE_CHANGED_MESSAGE);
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

    if (input.decision === "REQUEST_CHANGES") {
      return {
        projectPlanId: plan.id,
        status,
        currentStage: "PLANNING" as const,
      };
    }

    try {
      const advanced = await completeProjectPlanStageInTx(
        tx,
        await scopeFor(plan.tenantId, plan.space),
        plan.id,
        "PLANNING",
        {
          reason: `Planejamento aprovado pelo cliente (revisão ${approval.revision}).`,
        },
      );
      return {
        projectPlanId: plan.id,
        status,
        currentStage: advanced.startedCode,
      };
    } catch (err) {
      throw new PlanningApprovalTransitionError(plan.id, err);
    }
  });
}
