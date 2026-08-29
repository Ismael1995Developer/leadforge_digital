-- CreateEnum
CREATE TYPE "ProjectPlanStatus" AS ENUM ('IN_PROGRESS', 'IN_REVIEW', 'APPROVED');

-- AlterTable
ALTER TABLE "ProjectPlan" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "status" "ProjectPlanStatus" NOT NULL DEFAULT 'IN_PROGRESS';
