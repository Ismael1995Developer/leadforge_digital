-- Rodada 3 (Cliente no Projeto + resultado QA/Beta) — estritamente aditiva:
-- coluna nova opcional em ProjectPlan, enum novo, coluna nova opcional em
-- Task. Sem backfill, sem NOT NULL, sem tocar dado existente — linha antiga
-- (clientId/stageOutcome = NULL) continua uma linha válida.

-- ProjectPlan ganha um Client opcional. onDelete SET NULL: mesmo padrão de
-- Task.clientId/Meeting.clientId (Client nunca é hard-deletado, só soft
-- delete via deletedAt — isto raramente dispara na prática).
ALTER TABLE "ProjectPlan" ADD COLUMN "clientId" TEXT;

CREATE INDEX "ProjectPlan_tenantId_space_clientId_idx"
ON "ProjectPlan"("tenantId", "space", "clientId");

ALTER TABLE "ProjectPlan"
ADD CONSTRAINT "ProjectPlan_clientId_fkey"
FOREIGN KEY ("clientId") REFERENCES "Client"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

-- Veredito estruturado da fase (só QA e BETA usam — ver
-- STAGE_OUTCOME_ALLOWED em lib/planejamentos/stages.ts), independente do
-- status normal da Task. Sem índice: nunca é filtro de consulta em lote
-- nesta rodada, só leitura por Task.
CREATE TYPE "TaskStageOutcome" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED');

ALTER TABLE "Task" ADD COLUMN "stageOutcome" "TaskStageOutcome";
