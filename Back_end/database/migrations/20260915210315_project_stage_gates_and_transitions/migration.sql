-- CreateEnum
CREATE TYPE "ProjectPlanStageTransitionKind" AS ENUM ('FORWARD', 'BACKWARD', 'INITIALIZE');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "requiredForStageCompletion" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ProjectPlanStageTransition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "projectPlanId" TEXT NOT NULL,
    "kind" "ProjectPlanStageTransitionKind" NOT NULL,
    "fromCode" "ProjectPlanStageCode",
    "toCode" "ProjectPlanStageCode",
    "reason" TEXT,
    "reopenedCompletedAt" TIMESTAMP(3),
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectPlanStageTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectPlanStageTransition_projectPlanId_createdAt_idx" ON "ProjectPlanStageTransition"("projectPlanId", "createdAt");

-- CreateIndex
CREATE INDEX "ProjectPlanStageTransition_tenantId_space_createdAt_idx" ON "ProjectPlanStageTransition"("tenantId", "space", "createdAt");

-- AddForeignKey
ALTER TABLE "ProjectPlanStageTransition" ADD CONSTRAINT "ProjectPlanStageTransition_projectPlanId_fkey" FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

