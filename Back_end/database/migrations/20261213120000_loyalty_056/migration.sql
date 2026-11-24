-- Feature-056.1 — programa de fidelidade. Aditiva: duas tabelas novas e os tipos
-- de lançamento de crédito `loyalty_*` (as restrições do livro são recriadas
-- apenas com mais valores permitidos; nenhum lançamento antigo muda).
CREATE TABLE "SaasLoyaltyProgram" (
  "id" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "packages" TEXT[],
  "milestoneType" TEXT NOT NULL,
  "milestoneValue" INTEGER NOT NULL,
  "rewardType" TEXT NOT NULL,
  "rewardAmount" INTEGER NOT NULL,
  "rewardMonths" INTEGER,
  "graceDays" INTEGER NOT NULL DEFAULT 7,
  "expiresAfterDays" INTEGER,
  "maxPerOrganization" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasLoyaltyProgram_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasLoyaltyProgram_milestone_type" CHECK ("milestoneType" IN ('CONSECUTIVE_MONTHS','PAID_RENEWALS')),
  CONSTRAINT "SaasLoyaltyProgram_reward_type" CHECK ("rewardType" IN ('CREDIT_FIXED','CREDIT_PERCENT','SEATS')),
  CONSTRAINT "SaasLoyaltyProgram_status" CHECK ("status" IN ('ACTIVE','PAUSED','ENDED')),
  CONSTRAINT "SaasLoyaltyProgram_value_range" CHECK ("milestoneValue" BETWEEN 1 AND 60),
  CONSTRAINT "SaasLoyaltyProgram_amount_positive" CHECK ("rewardAmount" > 0),
  CONSTRAINT "SaasLoyaltyProgram_grace_range" CHECK ("graceDays" BETWEEN 0 AND 60),
  CONSTRAINT "SaasLoyaltyProgram_max_range" CHECK ("maxPerOrganization" BETWEEN 1 AND 24)
);
CREATE INDEX "SaasLoyaltyProgram_productKey_status_idx" ON "SaasLoyaltyProgram"("productKey","status");

CREATE TABLE "SaasLoyaltyReward" (
  "id" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "milestoneNumber" INTEGER NOT NULL,
  "chargeId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ELIGIBLE',
  "eligibleAt" TIMESTAMP(3) NOT NULL,
  "graceEndsAt" TIMESTAMP(3) NOT NULL,
  "approvedAt" TIMESTAMP(3),
  "amountCents" INTEGER,
  "ledgerEntryId" TEXT,
  "grantId" TEXT,
  "expiresAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaasLoyaltyReward_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasLoyaltyReward_status" CHECK ("status" IN ('ELIGIBLE','APPROVED','CANCELED','REVERSED','EXPIRED','REJECTED')),
  CONSTRAINT "SaasLoyaltyReward_milestone_positive" CHECK ("milestoneNumber" >= 1),
  CONSTRAINT "SaasLoyaltyReward_amount_positive" CHECK ("amountCents" IS NULL OR "amountCents" > 0)
);
CREATE UNIQUE INDEX "SaasLoyaltyReward_programId_organizationId_milestoneNumber_key" ON "SaasLoyaltyReward"("programId","organizationId","milestoneNumber");
CREATE INDEX "SaasLoyaltyReward_organizationId_createdAt_idx" ON "SaasLoyaltyReward"("organizationId","createdAt");
CREATE INDEX "SaasLoyaltyReward_status_graceEndsAt_idx" ON "SaasLoyaltyReward"("status","graceEndsAt");
CREATE INDEX "SaasLoyaltyReward_chargeId_idx" ON "SaasLoyaltyReward"("chargeId");
ALTER TABLE "SaasLoyaltyReward" ADD CONSTRAINT "SaasLoyaltyReward_programId_fkey"
  FOREIGN KEY ("programId") REFERENCES "SaasLoyaltyProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Livro de crédito: três tipos novos (prêmio +, reversão −, expiração −).
ALTER TABLE "SaasCreditLedgerEntry" DROP CONSTRAINT "SaasCreditLedgerEntry_kind_known";
ALTER TABLE "SaasCreditLedgerEntry" DROP CONSTRAINT "SaasCreditLedgerEntry_sign_matches_kind";
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_kind_known" CHECK ("kind" IN ('referral_reward', 'referral_reversal', 'charge_applied', 'charge_restored', 'adjustment', 'loyalty_reward', 'loyalty_reversal', 'loyalty_expired'));
ALTER TABLE "SaasCreditLedgerEntry" ADD CONSTRAINT "SaasCreditLedgerEntry_sign_matches_kind" CHECK (
  ("kind" IN ('referral_reward', 'charge_restored', 'loyalty_reward') AND "amountCents" > 0) OR
  ("kind" IN ('referral_reversal', 'charge_applied', 'loyalty_reversal', 'loyalty_expired') AND "amountCents" < 0) OR
  ("kind" = 'adjustment')
);
