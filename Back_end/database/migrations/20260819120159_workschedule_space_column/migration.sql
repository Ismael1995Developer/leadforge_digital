-- AlterTable
ALTER TABLE "WorkSchedule" ADD COLUMN     "space" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo';

