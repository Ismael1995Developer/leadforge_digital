import { prisma } from "@backend/lib/prisma";
import type { FollowUpResult } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { FOLLOW_UP_RESULT_LABELS } from "@backend/lib/tarefas/types";
import { logCommercialEvent } from "./eventos";
import { resetProposalRecoveryDeadlineWithinLock } from "@backend/lib/crm/recovery-window";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";

export interface FollowUpScheduleItem {
  sequence: number;
  daysAfter: number;
  label: string;
  dueAt: Date;
}

const FOLLOW_UP_STEPS = [
  { sequence: 1, daysAfter: 1, label: "Confirmar recebimento da proposta" },
  { sequence: 2, daysAfter: 3, label: "Reforçar benefícios da proposta" },
  { sequence: 3, daysAfter: 7, label: "Fazer última tentativa consultiva" },
  {
    sequence: 4,
    daysAfter: 15,
    label: "Encerrar follow-up e mover o negócio para nutrição",
  },
] as const;

export function buildProposalFollowUpSchedule(
  sentAt: Date,
): FollowUpScheduleItem[] {
  return FOLLOW_UP_STEPS.map((step) => ({
    ...step,
    dueAt: new Date(sentAt.getTime() + step.daysAfter * 24 * 60 * 60 * 1_000),
  }));
}

/**
 * Cria as quatro tarefas e seus marcadores de idempotência na mesma transação.
 * Reprocessar o envio não duplica lembretes.
 */
export async function createProposalFollowUps(
  proposalId: string,
  options: { sentAt?: Date; userId?: string } = {},
): Promise<number> {
  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    select: {
      id: true,
      tenantId: true,
      space: true,
      title: true,
      clientId: true,
      dealId: true,
    },
  });
  if (!proposal) return 0;

  const schedule = buildProposalFollowUpSchedule(options.sentAt ?? new Date());
  const created = await prisma.$transaction(async (tx) => {
    const existing = await tx.proposalFollowUp.findMany({
      where: { proposalId },
      select: { sequence: true },
    });
    const existingSequences = new Set(existing.map((item) => item.sequence));
    const missing = schedule.filter(
      (item) => !existingSequences.has(item.sequence),
    );
    if (missing.length === 0) return 0;

    const position = await tx.task.count({
      where: {
        tenantId: proposal.tenantId,
        space: proposal.space,
        status: "TODO",
        deletedAt: null,
      },
    });

    for (const [index, item] of missing.entries()) {
      const task = await tx.task.create({
        data: {
          tenantId: proposal.tenantId,
          space: proposal.space,
          title: `Follow-up D+${item.daysAfter} — ${proposal.title}`,
          description: `Lembrete comercial automático da proposta "${proposal.title}".`,
          clientId: proposal.clientId,
          status: "TODO",
          priority: item.daysAfter <= 3 ? "HIGH" : "MEDIUM",
          dueDate: item.dueAt,
          nextAction: item.label,
          nextActionAt: item.dueAt,
          position: position + index,
          proposalId: proposal.id,
          createdById: options.userId ?? null,
          // PR12: cadência de nutrição pré-venda — nunca operacional,
          // mesmo com `proposalId` e (às vezes) `clientId` incidental. Uma
          // Proposal que era SENT quando este follow-up nasceu e depois
          // virou ACCEPTED não reclassifica a Task histórica.
          workContext: "COMMERCIAL",
        },
      });
      await tx.proposalFollowUp.create({
        data: {
          tenantId: proposal.tenantId,
          space: proposal.space,
          proposalId: proposal.id,
          dealId: proposal.dealId,
          taskId: task.id,
          sequence: item.sequence,
          label: item.label,
          dueAt: item.dueAt,
        },
      });
    }
    return missing.length;
  });

  if (created > 0) {
    await logCommercialEvent({
      tenantId: proposal.tenantId,
      space: proposal.space,
      dealId: proposal.dealId,
      proposalId: proposal.id,
      type: "proposal.followups_created",
      message: `${created} lembrete(s) de follow-up criado(s) para a proposta "${proposal.title}".`,
      metadata: {
        cadence: schedule.map((item) => `D+${item.daysAfter}`),
      },
      userId: options.userId,
    });
  }
  return created;
}

export async function cancelProposalFollowUps(input: {
  proposalId?: string;
  dealId?: string;
  reason: string;
  userId?: string;
}): Promise<number> {
  if (!input.proposalId && !input.dealId) return 0;
  const pending = await prisma.proposalFollowUp.findMany({
    where: {
      status: "PENDING",
      ...(input.proposalId ? { proposalId: input.proposalId } : {}),
      ...(input.dealId ? { dealId: input.dealId } : {}),
    },
    select: {
      id: true,
      taskId: true,
      tenantId: true,
      space: true,
      proposalId: true,
      dealId: true,
      proposal: { select: { title: true } },
    },
  });
  if (pending.length === 0) return 0;

  const now = new Date();
  await prisma.$transaction([
    prisma.proposalFollowUp.updateMany({
      where: { id: { in: pending.map((item) => item.id) }, status: "PENDING" },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        cancelReason: input.reason,
      },
    }),
    prisma.task.updateMany({
      where: {
        id: { in: pending.map((item) => item.taskId) },
        status: { notIn: ["DONE", "CANCELLED", "SOLAR_DONE"] },
      },
      data: { status: "CANCELLED", cancelledAt: now },
    }),
  ]);

  const byProposal = new Map<string, (typeof pending)[number]>();
  for (const item of pending) byProposal.set(item.proposalId, item);
  await Promise.all(
    [...byProposal.values()].map((item) =>
      logCommercialEvent({
        tenantId: item.tenantId,
        space: item.space,
        dealId: item.dealId,
        proposalId: item.proposalId,
        type: "proposal.followups_cancelled",
        message: `Follow-ups pendentes da proposta "${item.proposal.title}" cancelados: ${input.reason}.`,
        metadata: { reason: input.reason },
        userId: input.userId,
      }),
    ),
  );
  return pending.length;
}

/**
 * Conclui uma atividade de follow-up comercial (Task type=FOLLOW_UP):
 * grava o resultado, marca concluída e, se um próximo contato for informado,
 * já cria a próxima tentativa e atualiza a "próxima ação" do negócio — nunca
 * deixa o negócio sem próxima ação quando o vendedor decide continuar
 * tentando (briefing CRM §10). Mesmo padrão das duas funções acima: prisma
 * direto, sem depender do repositório do Kanban nem do CRM.
 */
export async function completeDealFollowUp(
  taskId: string,
  input: {
    result: FollowUpResult;
    nextFollowUpAt?: Date;
    nextFollowUpNote?: string;
    userId?: string;
  },
): Promise<{ taskId: string; nextTaskId: string | null }> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, deletedAt: null },
  });
  if (!task) throw new NotFoundError("Atividade não encontrada");

  // Hotfix final PR 8 (item 4): a conclusão do follow-up (o SINAL de
  // recuperação em si) e o reinício da janela de recuperação do Deal
  // precisam commitar JUNTOS, sob o MESMO lock de stage do Deal — nunca
  // em dois passos separados. Em dois passos existe uma corrida real: o
  // follow-up já commitou DONE, mas se o sweep automático de LOST pegar o
  // lock do Deal ANTES do reset rodar, ele vê o deadline ainda vencido e
  // perde o negócio mesmo a recuperação já tendo, na prática, acontecido.
  const recoveryReset = await prisma.$transaction(
    async (tx) => {
      if (task.dealId) {
        await acquireStageTransitionLock(
          tx,
          task.tenantId,
          task.space,
          task.dealId,
        );
      }
      await tx.task.update({
        where: { id: taskId },
        data: {
          status: "DONE",
          completedAt: new Date(),
          followUpResult: input.result,
        },
      });
      if (!task.dealId) return false;
      return resetProposalRecoveryDeadlineWithinLock(
        tx,
        task.dealId,
        task.tenantId,
        task.space,
      );
    },
    { timeout: 15_000 },
  );

  let nextTaskId: string | null = null;
  if (input.nextFollowUpAt) {
    const position = await prisma.task.count({
      where: {
        tenantId: task.tenantId,
        space: task.space,
        status: "TODO",
        deletedAt: null,
      },
    });
    const nextTask = await prisma.task.create({
      data: {
        tenantId: task.tenantId,
        space: task.space,
        title: task.title,
        type: "FOLLOW_UP",
        clientId: task.clientId,
        dealId: task.dealId,
        contactId: task.contactId,
        assigneeId: task.assigneeId,
        priority: task.priority,
        status: "TODO",
        dueDate: input.nextFollowUpAt,
        nextAction: input.nextFollowUpNote || "Follow-up",
        nextActionAt: input.nextFollowUpAt,
        position,
        createdById: input.userId ?? null,
        // PR12: continuação de uma cadeia de follow-up comercial — sempre
        // COMMERCIAL, nunca herdado de `task.workContext` (a Task que está
        // sendo fechada aqui É um follow-up, então já era COMMERCIAL).
        workContext: "COMMERCIAL",
      },
    });
    nextTaskId = nextTask.id;
  }

  if (task.dealId) {
    await prisma.deal
      .update({
        where: { id: task.dealId },
        data: input.nextFollowUpAt
          ? {
              nextAction: input.nextFollowUpNote || "Follow-up",
              nextActionAt: input.nextFollowUpAt,
            }
          : {},
      })
      .catch(() => undefined);

    await logCommercialEvent({
      tenantId: task.tenantId,
      space: task.space,
      dealId: task.dealId,
      type: "deal.followup_completed",
      message: `Follow-up concluído: ${FOLLOW_UP_RESULT_LABELS[input.result]}.${
        nextTaskId ? " Próximo follow-up agendado." : ""
      }`,
      metadata: {
        result: input.result,
        nextFollowUpAt: input.nextFollowUpAt?.toISOString() ?? null,
      },
      userId: input.userId,
    });

    // PR 8 (item 8-B) / hotfix final (item 4): o reset em si já commitou
    // ATOMICAMENTE com a conclusão do follow-up, dentro da MESMA
    // transação (ver acima) — aqui só loga o evento (best-effort,
    // pós-commit, como todo `logCommercialEvent` deste módulo; o DADO que
    // o cron lê pra decidir LOST já está seguro desde o commit).
    if (recoveryReset) {
      await logCommercialEvent({
        tenantId: task.tenantId,
        space: task.space,
        type: "deal.recovery_window_reset",
        message:
          "Sinal de recuperação recebido — janela de renegociação reiniciada (+7 dias).",
        dealId: task.dealId,
      });
    }
  }

  return { taskId, nextTaskId };
}
