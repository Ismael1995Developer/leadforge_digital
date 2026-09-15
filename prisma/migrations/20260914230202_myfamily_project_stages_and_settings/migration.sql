-- CreateEnum
CREATE TYPE "ProjectPlanStageCode" AS ENUM ('BACKLOG', 'PLANNING', 'DEVELOPMENT', 'QA', 'BETA', 'WARRANTY', 'CLOSING');

-- CreateEnum
CREATE TYPE "ProjectPlanStageStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE', 'SKIPPED');

-- AlterEnum
ALTER TYPE "BillableRateScope" ADD VALUE 'SPACE';

-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "betaReserveDefaultMinutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "betaReservePresetMinutes" INTEGER[] DEFAULT ARRAY[60, 120, 180, 240]::INTEGER[],
ADD COLUMN     "planningDefaultMinutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "planningMaxMinutes" INTEGER NOT NULL DEFAULT 300,
ADD COLUMN     "planningPresetMinutes" INTEGER[] DEFAULT ARRAY[120, 180, 240, 300]::INTEGER[],
ADD COLUMN     "ticketOpenExposureLimitCents" INTEGER NOT NULL DEFAULT 200000,
ADD COLUMN     "ticketTriagePresetHours" INTEGER[] DEFAULT ARRAY[4, 8, 24, 48]::INTEGER[],
ADD COLUMN     "ticketTriageSlaHours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "warrantyDefaultDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "warrantyPresetDays" INTEGER[] DEFAULT ARRAY[15, 30, 60, 90]::INTEGER[];

-- CreateTable
CREATE TABLE "ProjectPlanStage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "projectPlanId" TEXT NOT NULL,
    "code" "ProjectPlanStageCode" NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "ProjectPlanStageStatus" NOT NULL DEFAULT 'PENDING',
    "estimatedMinutes" INTEGER,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ProjectPlanStage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectPlanStage_tenantId_space_projectPlanId_position_idx" ON "ProjectPlanStage"("tenantId", "space", "projectPlanId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPlanStage_projectPlanId_code_key" ON "ProjectPlanStage"("projectPlanId", "code");

-- AddForeignKey
ALTER TABLE "ProjectPlanStage" ADD CONSTRAINT "ProjectPlanStage_projectPlanId_fkey" FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

