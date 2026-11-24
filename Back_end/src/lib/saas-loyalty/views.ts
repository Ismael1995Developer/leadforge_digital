/**
 * Leituras da fidelidade (Feature-056.3): resultados para o Master e a visão do
 * próprio cliente. Só leitura; a organização do cliente vem da sessão, nunca
 * do corpo. Nenhuma regra de dinheiro mora aqui.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { getCreditBalance } from "@backend/lib/saas-credits/wallet";
import { metricOf, type MilestoneType, type PaidCharge } from "./milestones";

type Db = PrismaClient | Prisma.TransactionClient;

export interface LoyaltyResults {
  programs: Array<{
    programId: string;
    name: string;
    /** Clientes vinculados ao programa. */
    enrolled: number;
    productKey: string;
    status: string;
    eligible: number;
    approved: number;
    reversed: number;
    expired: number;
    canceled: number;
    /** Soma dos créditos aprovados (centavos), inclusive os depois revertidos/expirados. */
    issuedCents: number;
    /** Dos aprovados que depois foram revertidos ou expirados. */
    returnedCents: number;
  }>;
}

export async function loyaltyResults(db: Db): Promise<LoyaltyResults> {
  const programs = await db.saasLoyaltyProgram.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, name: true, productKey: true, status: true },
  });
  const enrolledBy = await db.saasLoyaltyEnrollment.groupBy({
    by: ["programId"],
    where: { programId: { in: programs.map((p) => p.id) } },
    _count: { _all: true },
  });
  const rewards = await db.saasLoyaltyReward.groupBy({
    by: ["programId", "status"],
    where: { programId: { in: programs.map((p) => p.id) } },
    _count: { _all: true },
    _sum: { amountCents: true },
  });
  const of = (programId: string, status: string) =>
    rewards.find((r) => r.programId === programId && r.status === status);
  return {
    programs: programs.map((p) => {
      const count = (status: string) => of(p.id, status)?._count._all ?? 0;
      const sum = (status: string) => of(p.id, status)?._sum.amountCents ?? 0;
      return {
        programId: p.id,
        name: p.name,
        productKey: p.productKey,
        status: p.status,
        enrolled:
          enrolledBy.find((e) => e.programId === p.id)?._count._all ?? 0,
        eligible: count("ELIGIBLE"),
        approved: count("APPROVED"),
        reversed: count("REVERSED"),
        expired: count("EXPIRED"),
        canceled: count("CANCELED"),
        issuedCents: sum("APPROVED") + sum("REVERSED") + sum("EXPIRED"),
        returnedCents: sum("REVERSED") + sum("EXPIRED"),
      };
    }),
  };
}

export interface CustomerLoyaltyView {
  balanceCents: number;
  programs: Array<{
    id: string;
    name: string;
    /** Código do vínculo do cliente com o programa (nulo = ainda não vinculado). */
    code: string | null;
    milestoneType: MilestoneType;
    milestoneValue: number;
    rewardType: string;
    rewardAmount: number;
    graceDays: number;
    /** Quanto já cumpriu na métrica do programa (meses ou renovações). */
    progress: number;
    /** Quanto falta para o próximo marco. */
    remaining: number;
  }>;
  history: Array<{
    id: string;
    programName: string;
    milestoneNumber: number;
    status: string;
    amountCents: number | null;
    eligibleAt: string;
    approvedAt: string | null;
    expiresAt: string | null;
  }>;
}

/** Visão do cliente: só da PRÓPRIA organização e do produto pedido. */
export async function customerLoyaltyView(
  db: Db,
  organizationId: string,
  productKey: string,
): Promise<CustomerLoyaltyView> {
  const [programs, enrollments, rewards, charges, balanceCents] =
    await Promise.all([
      db.saasLoyaltyProgram.findMany({
        where: {
          productKey,
          status: { in: ["ACTIVE", "PAUSED"] },
          deletedAt: null,
        },
        orderBy: { createdAt: "asc" },
      }),
      db.saasLoyaltyEnrollment.findMany({
        where: { organizationId, productKey },
        select: { programId: true, code: true },
      }),
      db.saasLoyaltyReward.findMany({
        where: { organizationId, productKey },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { program: { select: { name: true } } },
      }),
      db.saasCharge.findMany({
        where: {
          organizationId,
          status: "paid",
          paidAt: { not: null },
          subscription: { product: { key: productKey } },
        },
        orderBy: { periodStart: "desc" },
        take: 200,
        select: {
          id: true,
          periodStart: true,
          periodEnd: true,
          dueAt: true,
          paidAt: true,
          billingCycle: true,
          packageCode: true,
        },
      }),
      getCreditBalance(db, organizationId, productKey),
    ]);
  const paid: Array<PaidCharge & { packageCode: string }> = charges.flatMap(
    (c) =>
      c.paidAt
        ? [
            {
              id: c.id,
              periodStart: c.periodStart,
              periodEnd: c.periodEnd,
              dueAt: c.dueAt,
              paidAt: c.paidAt,
              billingCycle: c.billingCycle as "monthly" | "yearly",
              packageCode: c.packageCode,
            },
          ]
        : [],
  );
  const currentPackage = paid[0]?.packageCode;
  const codeOf = new Map(enrollments.map((e) => [e.programId, e.code]));
  return {
    balanceCents,
    programs: programs
      // Pausado só aparece para quem já está vinculado.
      .filter((p) => p.status === "ACTIVE" || codeOf.has(p.id))
      .filter(
        (p) =>
          p.packages.length === 0 ||
          (currentPackage !== undefined && p.packages.includes(currentPackage)),
      )
      .map((p) => {
        const progress = metricOf(p.milestoneType as MilestoneType, paid);
        return {
          id: p.id,
          name: p.name,
          code: codeOf.get(p.id) ?? null,
          milestoneType: p.milestoneType as MilestoneType,
          milestoneValue: p.milestoneValue,
          rewardType: p.rewardType,
          rewardAmount: p.rewardAmount,
          graceDays: p.graceDays,
          progress,
          remaining: p.milestoneValue - (progress % p.milestoneValue),
        };
      }),
    history: rewards.map((r) => ({
      id: r.id,
      programName: r.program.name,
      milestoneNumber: r.milestoneNumber,
      status: r.status,
      amountCents: r.amountCents,
      eligibleAt: r.eligibleAt.toISOString(),
      approvedAt: r.approvedAt?.toISOString() ?? null,
      expiresAt: r.expiresAt?.toISOString() ?? null,
    })),
  };
}
