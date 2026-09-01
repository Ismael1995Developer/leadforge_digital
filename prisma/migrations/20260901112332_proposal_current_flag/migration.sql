-- AlterTable
ALTER TABLE "Proposal" ADD COLUMN     "isCurrent" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Proposal_tenantId_space_dealId_idx" ON "Proposal"("tenantId", "space", "dealId");

