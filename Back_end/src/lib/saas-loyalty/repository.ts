/**
 * Programas de fidelidade e elegibilidade (Feature-056.1). Aqui NADA vira
 * dinheiro: o pagamento confirmado só deixa o marco `ELIGIBLE`, com a carência
 * correndo. A aprovação e o crédito são da 056.2 (job), depois da carência e se
 * a cobrança continuar paga.
 *
 * `onLoyaltyChargePaid` roda DENTRO da transação do pagamento, depois de a
 * cobrança virar `paid`. Só usa leituras, `updateMany` e `createMany
 * skipDuplicates` (um erro de banco abortaria a transação do pagamento): repetir o evento nunca duplica,
 * pela chave única programa × organização × número do marco.
 */

import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { cleanText } from "@backend/lib/saas-help/validation";
import {
  MILESTONE_TYPES,
  consecutiveMonths,
  newlyReached,
  type MilestoneType,
  type PaidCharge,
} from "./milestones";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
export const LOYALTY_PRODUCTS = ["leadforge_flow", "erp_juridico"] as const;
export const REWARD_TYPES = [
  "CREDIT_FIXED",
  "CREDIT_PERCENT",
  "SEATS",
] as const;
export type RewardType = (typeof REWARD_TYPES)[number];
export const PROGRAM_STATUSES = ["ACTIVE", "PAUSED", "ENDED"] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

export const programCreateSchema = z
  .object({
    productKey: z.enum(LOYALTY_PRODUCTS),
    name: z.string().transform(cleanText).pipe(z.string().min(2).max(80)),
    /** Vazio = todos os planos pagos do produto. */
    packages: z
      .array(z.enum(["plus", "premium"]))
      .max(2)
      .default([]),
    milestoneType: z.enum(MILESTONE_TYPES),
    milestoneValue: z.number().int().min(1).max(60),
    rewardType: z.enum(REWARD_TYPES),
    /** Centavos (fixo), pontos-base da cobrança (percentual) ou assentos. */
    rewardAmount: z.number().int().min(1).max(10_000_000),
    rewardMonths: z.number().int().min(1).max(24).nullable().optional(),
    graceDays: z.number().int().min(0).max(60).default(7),
    expiresAfterDays: z.number().int().min(1).max(730).nullable().optional(),
    maxPerOrganization: z.number().int().min(1).max(24).default(1),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.rewardType === "CREDIT_PERCENT" && v.rewardAmount > 5000) {
      ctx.addIssue({
        code: "custom",
        path: ["rewardAmount"],
        message: "o desconto percentual vai até 50%",
      });
    }
    if (v.rewardType === "SEATS") {
      if (v.productKey !== "leadforge_flow") {
        ctx.addIssue({
          code: "custom",
          path: ["rewardType"],
          message: "assentos só existem no Flow",
        });
      }
      if (!v.rewardMonths) {
        ctx.addIssue({
          code: "custom",
          path: ["rewardMonths"],
          message: "informe por quantos meses valem os assentos",
        });
      }
    }
  });
export type ProgramCreate = z.infer<typeof programCreateSchema>;

export interface ProgramDTO {
  id: string;
  productKey: string;
  name: string;
  packages: string[];
  milestoneType: MilestoneType;
  milestoneValue: number;
  rewardType: RewardType;
  rewardAmount: number;
  rewardMonths: number | null;
  graceDays: number;
  expiresAfterDays: number | null;
  maxPerOrganization: number;
  status: ProgramStatus;
}

const toDto = (r: Prisma.SaasLoyaltyProgramGetPayload<object>): ProgramDTO => ({
  id: r.id,
  productKey: r.productKey,
  name: r.name,
  packages: r.packages,
  milestoneType: r.milestoneType as MilestoneType,
  milestoneValue: r.milestoneValue,
  rewardType: r.rewardType as RewardType,
  rewardAmount: r.rewardAmount,
  rewardMonths: r.rewardMonths,
  graceDays: r.graceDays,
  expiresAfterDays: r.expiresAfterDays,
  maxPerOrganization: r.maxPerOrganization,
  status: r.status as ProgramStatus,
});

export async function createProgram(
  db: Db,
  input: ProgramCreate,
  userId: string,
): Promise<{ id: string }> {
  return db.saasLoyaltyProgram.create({
    data: {
      ...input,
      rewardMonths: input.rewardMonths ?? null,
      expiresAfterDays: input.expiresAfterDays ?? null,
      createdById: userId,
    },
    select: { id: true },
  });
}

export async function listPrograms(db: Db): Promise<ProgramDTO[]> {
  const rows = await db.saasLoyaltyProgram.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map(toDto);
}

/**
 * Ativar, pausar ou encerrar. `ENDED` é definitivo e cancela os marcos que
 * ainda esperam a carência (premissa conservadora para dinheiro: programa
 * encerrado não paga o que ainda não foi aprovado).
 */
export async function setProgramStatus(
  db: PrismaClient,
  id: string,
  status: ProgramStatus,
  now: Date = new Date(),
): Promise<{ changed: boolean }> {
  return db.$transaction(async (tx) => {
    const cur = await tx.saasLoyaltyProgram.findFirst({
      where: { id, deletedAt: null },
    });
    if (!cur) throw new NotFoundError("programa inexistente");
    if (cur.status === "ENDED") {
      if (status === "ENDED") return { changed: false };
      throw new BadRequestError("programa encerrado não pode ser reaberto");
    }
    if (cur.status === status) return { changed: false };
    await tx.saasLoyaltyProgram.update({ where: { id }, data: { status } });
    if (status === "ENDED") {
      await tx.saasLoyaltyReward.updateMany({
        where: { programId: id, status: "ELIGIBLE" },
        data: { status: "CANCELED", endedAt: now },
      });
    }
    return { changed: true };
  });
}

/** Código do vínculo (aleatório; colisão é tratada por skipDuplicates). */
function enrollmentCode(): string {
  return `FID-${randomBytes(5).toString("hex").toUpperCase()}`;
}

/** Cobranças pagas da organização no produto, para contar os marcos. */
async function paidCharges(
  db: Db,
  organizationId: string,
  productKey: string,
): Promise<PaidCharge[]> {
  const rows = await db.saasCharge.findMany({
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
    },
  });
  return rows.flatMap((r) =>
    r.paidAt
      ? [
          {
            id: r.id,
            periodStart: r.periodStart,
            periodEnd: r.periodEnd,
            dueAt: r.dueAt,
            paidAt: r.paidAt,
            billingCycle: r.billingCycle as "monthly" | "yearly",
          },
        ]
      : [],
  );
}

/** Gancho do pagamento confirmado: deixa `ELIGIBLE` os marcos que ESTA cobrança fechou. */
export async function onLoyaltyChargePaid(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; chargeId: string; now: Date },
): Promise<{ eligible: number }> {
  const charge = await tx.saasCharge.findUnique({
    where: { id: input.chargeId },
    select: {
      status: true,
      packageCode: true,
      organizationId: true,
      subscription: { select: { product: { select: { key: true } } } },
    },
  });
  // Sem pagamento confirmado não há marco.
  if (
    !charge ||
    charge.status !== "paid" ||
    charge.organizationId !== input.organizationId
  ) {
    return { eligible: 0 };
  }
  const productKey = charge.subscription.product.key;
  // Programa ATIVO vincula quem entra; PAUSADO só vale para quem já é vinculado.
  const programs = await tx.saasLoyaltyProgram.findMany({
    where: {
      productKey,
      status: { in: ["ACTIVE", "PAUSED"] },
      deletedAt: null,
    },
  });
  const applicable = programs.filter(
    (p) => p.packages.length === 0 || p.packages.includes(charge.packageCode),
  );
  if (applicable.length === 0) return { eligible: 0 };

  const enrolled = new Set(
    (
      await tx.saasLoyaltyEnrollment.findMany({
        where: {
          organizationId: input.organizationId,
          programId: { in: applicable.map((p) => p.id) },
        },
        select: { programId: true },
      })
    ).map((e) => e.programId),
  );
  const toEnroll = applicable.filter(
    (p) => p.status === "ACTIVE" && !enrolled.has(p.id),
  );
  if (toEnroll.length > 0) {
    // createMany + skipDuplicates: concorrência e replay nunca abortam a
    // transação do pagamento (um P2002 comum abortaria).
    await tx.saasLoyaltyEnrollment.createMany({
      data: toEnroll.map((p) => ({
        programId: p.id,
        organizationId: input.organizationId,
        productKey,
        code: enrollmentCode(),
        enrolledAt: input.now,
      })),
      skipDuplicates: true,
    });
  }
  const entitled = applicable.filter(
    (p) => enrolled.has(p.id) || toEnroll.some((t) => t.id === p.id),
  );

  const all = await paidCharges(tx, input.organizationId, productKey);
  const before = all.filter((c) => c.id !== input.chargeId);
  const current = all.find((c) => c.id === input.chargeId);
  let eligible = 0;
  for (const program of entitled) {
    // Atraso quebra a sequência de meses seguidos de quem já a vinha mantendo:
    // marca o vínculo; o aviso ao cliente sai no job (fora desta transação).
    if (
      program.milestoneType === "CONSECUTIVE_MONTHS" &&
      enrolled.has(program.id) &&
      current &&
      current.paidAt.getTime() > current.dueAt.getTime() &&
      consecutiveMonths(before) > 0
    ) {
      await tx.saasLoyaltyEnrollment.updateMany({
        where: {
          programId: program.id,
          organizationId: input.organizationId,
          OR: [
            { brokenChargeId: null },
            { brokenChargeId: { not: input.chargeId } },
          ],
        },
        data: {
          brokenChargeId: input.chargeId,
          brokenAt: input.now,
          breakNotifiedAt: null,
        },
      });
    }
    const numbers = newlyReached({
      type: program.milestoneType as MilestoneType,
      value: program.milestoneValue,
      max: program.maxPerOrganization,
      all,
      currentChargeId: input.chargeId,
    });
    if (numbers.length === 0) continue;
    const created = await tx.saasLoyaltyReward.createMany({
      data: numbers.map((milestoneNumber) => ({
        programId: program.id,
        organizationId: input.organizationId,
        productKey,
        milestoneNumber,
        chargeId: input.chargeId,
        eligibleAt: input.now,
        graceEndsAt: new Date(input.now.getTime() + program.graceDays * DAY_MS),
      })),
      skipDuplicates: true,
    });
    eligible += created.count;
  }
  return { eligible };
}
