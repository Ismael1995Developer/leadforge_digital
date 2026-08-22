-- AlterTable
ALTER TABLE "Proposal" ADD COLUMN     "billingPlanVersion" INTEGER,
ADD COLUMN     "commercialTermsSnapshot" JSONB,
ADD COLUMN     "contractTermMonths" INTEGER,
ADD COLUMN     "recurringCadenceMonths" INTEGER,
ADD COLUMN     "setupInstallmentCadenceMonths" INTEGER,
ADD COLUMN     "setupInstallmentCount" INTEGER;
