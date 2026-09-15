-- CreateEnum
CREATE TYPE "TicketTriageState" AS ENUM ('PENDING_TRIAGE', 'READY', 'AWAITING_CLIENT_APPROVAL', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "CommercialFlowEvent" ADD COLUMN     "ticketId" TEXT;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "billable" BOOLEAN,
ADD COLUMN     "billingDecisionAt" TIMESTAMP(3),
ADD COLUMN     "billingDecisionById" TEXT,
ADD COLUMN     "billingReason" TEXT,
ADD COLUMN     "clientDecisionAt" TIMESTAMP(3),
ADD COLUMN     "clientDecisionIp" TEXT,
ADD COLUMN     "clientDecisionUserAgent" TEXT,
ADD COLUMN     "estimatedAmountCents" INTEGER,
ADD COLUMN     "estimatedMinutes" INTEGER,
ADD COLUMN     "exposureAtTriageCents" INTEGER,
ADD COLUMN     "exposureLimitCentsSnapshot" INTEGER,
ADD COLUMN     "hourlyRateCentsSnapshot" INTEGER,
ADD COLUMN     "projectReference" TEXT,
ADD COLUMN     "requiresClientApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "technicalAnalysis" TEXT,
ADD COLUMN     "triageDueAt" TIMESTAMP(3),
ADD COLUMN     "triageState" "TicketTriageState" NOT NULL DEFAULT 'PENDING_TRIAGE',
ADD COLUMN     "triagedAt" TIMESTAMP(3),
ADD COLUMN     "triagedById" TEXT;

-- CreateTable
CREATE TABLE "TicketApprovalToken" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketApprovalToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TicketApprovalToken_tokenHash_key" ON "TicketApprovalToken"("tokenHash");

-- CreateIndex
CREATE INDEX "TicketApprovalToken_ticketId_idx" ON "TicketApprovalToken"("ticketId");

-- CreateIndex
CREATE INDEX "CommercialFlowEvent_ticketId_idx" ON "CommercialFlowEvent"("ticketId");

-- CreateIndex
CREATE INDEX "Ticket_tenantId_space_billable_triageState_idx" ON "Ticket"("tenantId", "space", "billable", "triageState");

-- AddForeignKey
ALTER TABLE "TicketApprovalToken" ADD CONSTRAINT "TicketApprovalToken_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

