-- CreateEnum
CREATE TYPE "TaskType" AS ENUM ('TASK', 'CALL', 'MEETING', 'FOLLOW_UP', 'SEND_PROPOSAL', 'SEND_MESSAGE', 'VISIT', 'REMINDER', 'OTHER');

-- CreateEnum
CREATE TYPE "FollowUpResult" AS ENUM ('RESPONDEU', 'PEDIU_RETORNO_DEPOIS', 'SEM_RESPOSTA', 'NUMERO_INVALIDO', 'SEM_INTERESSE', 'EM_ANALISE', 'PROPOSTA_ENVIADA', 'REUNIAO_MARCADA');

-- CreateEnum
CREATE TYPE "TaskRecurrence" AS ENUM ('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "contactId" TEXT,
ADD COLUMN     "followUpResult" "FollowUpResult",
ADD COLUMN     "outcome" TEXT,
ADD COLUMN     "recurrence" "TaskRecurrence",
ADD COLUMN     "remindBeforeMinutes" INTEGER,
ADD COLUMN     "type" "TaskType" NOT NULL DEFAULT 'TASK';

-- CreateIndex
CREATE INDEX "Task_tenantId_space_type_status_idx" ON "Task"("tenantId", "space", "type", "status");

