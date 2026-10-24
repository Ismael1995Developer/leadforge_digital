-- Modalidade de cobrança do projeto e autorização de adicional (HYBRID).
-- Aditiva e sem backfill: todo projeto existente fica com "billingModel"
-- NULL (= não definido), e nada dele é cobrado por hora até o Financeiro
-- escolher a modalidade.

-- CreateEnum
CREATE TYPE "ProjectPlanBillingModel" AS ENUM ('HOURLY', 'FIXED_PRICE', 'HYBRID');

-- AlterTable
ALTER TABLE "ProjectPlan" ADD COLUMN     "billingModel" "ProjectPlanBillingModel";

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "additionalBillingAuthorizedAt" TIMESTAMP(3),
ADD COLUMN     "additionalBillingAuthorizedById" TEXT;
