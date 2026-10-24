-- Rodada 4 (Gate QA/Beta + reteste explícito) — estritamente aditiva:
-- coluna nova opcional em Task + índice. Sem backfill, sem NOT NULL, sem
-- FK (soft-reference, mesmo padrão de Task.projectPlanId/ticketId). Linha
-- antiga (retestOfTaskId = NULL) continua uma tentativa única e válida.

ALTER TABLE "Task" ADD COLUMN "retestOfTaskId" TEXT;

CREATE INDEX "Task_retestOfTaskId_idx" ON "Task"("retestOfTaskId");
