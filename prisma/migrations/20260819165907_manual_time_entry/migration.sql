-- CreateEnum
CREATE TYPE "TimeEntryOrigin" AS ENUM ('TIMER', 'MANUAL');

-- AlterTable
ALTER TABLE "TaskTimeEntry" ADD COLUMN     "editedById" TEXT,
ADD COLUMN     "origin" "TimeEntryOrigin",
ADD COLUMN     "performedById" TEXT,
ADD COLUMN     "scheduleSnapshot" JSONB;

-- CreateIndex
CREATE INDEX "TaskTimeEntry_performedById_executor_startedAt_idx" ON "TaskTimeEntry"("performedById", "executor", "startedAt");

-- Backfill seguro (Fase 8.6): para toda entrada HUMAN existente, createdById
-- (quem registrou) é a melhor evidência disponível de quem executou — o
-- fluxo de timer sempre exigiu que Start/Stop fossem da própria sessão
-- autenticada. Preserva essa informação em performedById; não inventa nada
-- quando createdById também é nulo (fica null, tratado como legado sem
-- executor identificado).
UPDATE "TaskTimeEntry"
SET "performedById" = "createdById"
WHERE "executor" = 'HUMAN' AND "createdById" IS NOT NULL;
