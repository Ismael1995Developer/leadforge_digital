-- AlterTable
ALTER TABLE "TaskActiveSession" ADD COLUMN     "scheduleSnapshot" JSONB;

-- AlterTable
ALTER TABLE "TaskTimeEntry" ADD COLUMN     "overtimeSeconds" INTEGER,
ADD COLUMN     "regularSeconds" INTEGER;

