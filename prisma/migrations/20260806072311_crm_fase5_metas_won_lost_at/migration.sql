-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "lostAt" TIMESTAMP(3),
ADD COLUMN     "wonAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SalesGoal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "assigneeId" TEXT,
    "targetRevenue" DECIMAL(12,2),
    "targetDeals" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesGoal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesGoal_tenantId_space_period_idx" ON "SalesGoal"("tenantId", "space", "period");

-- CreateIndex
CREATE UNIQUE INDEX "SalesGoal_tenantId_space_period_assigneeId_key" ON "SalesGoal"("tenantId", "space", "period", "assigneeId");

