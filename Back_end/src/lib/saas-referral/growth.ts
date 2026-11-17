/**
 * Programa de indicação por produto (Feature-038.1): regras configuráveis em
 * `SaasGrowthProgram`. Sem registro, vale o comportamento legado
 * (`REFERRAL_REWARD`: 2 assentos do Flow, sem carência). A emissão da
 * recompensa só passa a usar estes campos na 038.2.
 */

import type { PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api-errors";
import { REFERRAL_REWARD } from "./code";

type Db = PrismaClient | Prisma.TransactionClient;

export const GROWTH_PRODUCTS = ["leadforge_flow", "erp_juridico"] as const;
export const REWARD_TYPES = [
  "SEATS",
  "CREDIT_FIXED",
  "CREDIT_PERCENT",
  "DISCOUNT",
] as const;

export interface GrowthProgramDTO {
  productKey: string;
  active: boolean;
  rewardType: (typeof REWARD_TYPES)[number];
  rewardAmount: number;
  rewardMonths: number | null;
  validationDays: number;
  maxRewardsPerReferrer: number | null;
  affiliateCommissionBps: number | null;
  /** `true` quando ainda não há registro e vale o padrão legado. */
  isDefault: boolean;
}

export const programUpdateSchema = z
  .object({
    active: z.boolean(),
    rewardType: z.enum(REWARD_TYPES),
    rewardAmount: z.number().int().min(0).max(10_000_000),
    rewardMonths: z.number().int().min(1).max(60).nullable(),
    validationDays: z.number().int().min(0).max(90),
    maxRewardsPerReferrer: z.number().int().min(1).max(10_000).nullable(),
    affiliateCommissionBps: z.number().int().min(1).max(5000).nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    // Percentuais em pontos-base: no máximo 100%.
    if (
      (v.rewardType === "CREDIT_PERCENT" || v.rewardType === "DISCOUNT") &&
      v.rewardAmount > 10_000
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["rewardAmount"],
        message: "percentual acima de 100%",
      });
    }
    if (v.rewardType === "SEATS" && v.rewardMonths === null) {
      ctx.addIssue({
        code: "custom",
        path: ["rewardMonths"],
        message: "informe por quantos meses valem os assentos",
      });
    }
  });

export function defaultProgram(productKey: string): GrowthProgramDTO {
  return {
    productKey,
    active: true,
    rewardType: "SEATS",
    rewardAmount: REFERRAL_REWARD.amount,
    rewardMonths: REFERRAL_REWARD.months,
    validationDays: 0,
    maxRewardsPerReferrer: null,
    affiliateCommissionBps: null,
    isDefault: true,
  };
}

function isKnownProduct(productKey: string): boolean {
  return (GROWTH_PRODUCTS as readonly string[]).includes(productKey);
}

export async function getProgram(
  db: Db,
  productKey: string,
): Promise<GrowthProgramDTO> {
  const row = await db.saasGrowthProgram.findUnique({ where: { productKey } });
  if (!row) return defaultProgram(productKey);
  return {
    productKey: row.productKey,
    active: row.active,
    rewardType: row.rewardType,
    rewardAmount: row.rewardAmount,
    rewardMonths: row.rewardMonths,
    validationDays: row.validationDays,
    maxRewardsPerReferrer: row.maxRewardsPerReferrer,
    affiliateCommissionBps: row.affiliateCommissionBps,
    isDefault: false,
  };
}

export async function listPrograms(db: Db): Promise<GrowthProgramDTO[]> {
  return Promise.all(GROWTH_PRODUCTS.map((key) => getProgram(db, key)));
}

export async function upsertProgram(
  db: Db,
  productKey: string,
  input: z.infer<typeof programUpdateSchema>,
): Promise<GrowthProgramDTO> {
  if (!isKnownProduct(productKey))
    throw new BadRequestError("produto inválido");
  // Só o Flow tem assento hoje; no LegisPro o benefício é crédito ou desconto.
  if (input.rewardType === "SEATS" && productKey !== "leadforge_flow") {
    throw new BadRequestError("assentos só existem no LeadForge Flow");
  }
  await db.saasGrowthProgram.upsert({
    where: { productKey },
    create: { productKey, ...input },
    update: input,
  });
  return getProgram(db, productKey);
}
