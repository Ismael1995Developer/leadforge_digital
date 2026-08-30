-- CreateEnum
CREATE TYPE "ProjectComplexity" AS ENUM ('SIMPLE', 'MEDIUM', 'HIGH', 'VERY_HIGH');

-- AlterTable
ALTER TABLE "ProjectPlan" ADD COLUMN     "complexity" "ProjectComplexity",
ADD COLUMN     "plannedEstimatedMinutes" INTEGER;
