-- AlterEnum
ALTER TYPE "TicketTriageState" ADD VALUE 'DEFERRED';

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "approvalEscalatedAt" TIMESTAMP(3),
ADD COLUMN     "complexity" "ProjectComplexity",
ADD COLUMN     "decidedByApproverEmail" TEXT,
ADD COLUMN     "decisionReason" TEXT,
ADD COLUMN     "deferredUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TicketApprovalToken" ADD COLUMN     "approverEmail" TEXT,
ADD COLUMN     "approverOrder" INTEGER;

-- CreateTable
CREATE TABLE "TicketApproverConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "primaryEmail" TEXT NOT NULL,
    "primaryName" TEXT,
    "secondaryEmail" TEXT,
    "secondaryName" TEXT,
    "responseDeadlineHours" INTEGER NOT NULL DEFAULT 48,
    "countBusinessHoursOnly" BOOLEAN NOT NULL DEFAULT true,
    "businessDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "businessStart" TEXT NOT NULL DEFAULT '08:00',
    "businessEnd" TEXT NOT NULL DEFAULT '18:00',
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketApproverConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TicketApproverConfig_tenantId_space_key" ON "TicketApproverConfig"("tenantId", "space");

