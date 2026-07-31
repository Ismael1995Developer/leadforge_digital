import { prisma } from "@/lib/prisma";
import { logCommercialEvent } from "./eventos";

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
      data: { status: "CANCELLED" },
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
