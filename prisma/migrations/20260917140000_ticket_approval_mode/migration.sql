-- CreateEnum
CREATE TYPE "TicketApprovalMode" AS ENUM ('LEGACY_EXPOSURE', 'REQUIRED', 'DISABLED');

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "approvalModeAtTriage" "TicketApprovalMode";

-- AlterTable
ALTER TABLE "TicketApproverConfig" ADD COLUMN     "requireExternalApproval" BOOLEAN NOT NULL DEFAULT true;

