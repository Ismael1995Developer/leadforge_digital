-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "meetingId" TEXT,
ADD COLUMN     "projectPlanId" TEXT;

-- CreateTable
CREATE TABLE "ProjectPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ProjectPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPlan_meetingId_key" ON "ProjectPlan"("meetingId");

-- CreateIndex
CREATE INDEX "ProjectPlan_tenantId_space_idx" ON "ProjectPlan"("tenantId", "space");

-- CreateIndex
CREATE INDEX "Task_projectPlanId_idx" ON "Task"("projectPlanId");

-- CreateIndex
CREATE INDEX "Task_meetingId_idx" ON "Task"("meetingId");
