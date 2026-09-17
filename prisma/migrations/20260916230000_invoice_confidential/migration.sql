-- CreateEnum
CREATE TYPE "ConfidentialReason" AS ENUM ('PAYROLL', 'THIRD_PARTY', 'PARTNER_PAYOUT', 'OTHER');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "confidential" BOOLEAN,
ADD COLUMN     "confidentialReason" "ConfidentialReason";

-- CreateIndex
CREATE INDEX "Invoice_tenantId_confidential_idx" ON "Invoice"("tenantId", "confidential");

