-- CreateEnum
CREATE TYPE "SaasGrowthRewardType" AS ENUM ('SEATS', 'CREDIT_FIXED', 'CREDIT_PERCENT', 'DISCOUNT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SaasReferralStatus" ADD VALUE 'ELIGIBLE';
ALTER TYPE "SaasReferralStatus" ADD VALUE 'APPROVED';
ALTER TYPE "SaasReferralStatus" ADD VALUE 'CANCELED';
ALTER TYPE "SaasReferralStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "SaasReferralAttribution" ADD COLUMN     "chargeId" TEXT,
ADD COLUMN     "eligibleAt" TIMESTAMP(3),
ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "productKey" TEXT,
ADD COLUMN     "rejectReason" TEXT,
ADD COLUMN     "validationEndsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SaasGrowthProgram" (
    "id" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "rewardType" "SaasGrowthRewardType" NOT NULL DEFAULT 'SEATS',
    "rewardAmount" INTEGER NOT NULL DEFAULT 2,
    "rewardMonths" INTEGER,
    "validationDays" INTEGER NOT NULL DEFAULT 7,
    "maxRewardsPerReferrer" INTEGER,
    "affiliateCommissionBps" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasGrowthProgram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaasReferralClick" (
    "id" TEXT NOT NULL,
    "codeId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SaasReferralClick_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaasGrowthProgram_productKey_key" ON "SaasGrowthProgram"("productKey");

-- CreateIndex
CREATE UNIQUE INDEX "SaasReferralClick_codeId_day_key" ON "SaasReferralClick"("codeId", "day");

-- CreateIndex
CREATE INDEX "SaasReferralAttribution_organizationId_idx" ON "SaasReferralAttribution"("organizationId");

-- AddForeignKey
ALTER TABLE "SaasReferralClick" ADD CONSTRAINT "SaasReferralClick_codeId_fkey" FOREIGN KEY ("codeId") REFERENCES "SaasReferralCode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

