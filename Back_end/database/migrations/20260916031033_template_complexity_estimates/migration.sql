-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "taskEstimateMaxMinutes" INTEGER NOT NULL DEFAULT 2400;

-- AlterTable
ALTER TABLE "ProjectTemplateTask" ADD COLUMN     "highEstimatedMinutes" INTEGER,
ADD COLUMN     "mediumEstimatedMinutes" INTEGER,
ADD COLUMN     "simpleEstimatedMinutes" INTEGER,
ADD COLUMN     "veryHighEstimatedMinutes" INTEGER;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "complexity" "ProjectComplexity";

