-- Projeto deixa de depender exclusivamente de reunião (MyFamily Fase C).
--
-- Migration INCREMENTAL e preservadora: nenhuma coluna é removida, nenhuma
-- linha é apagada. As duas mudanças "destrutivas" só AFROUXAM restrições
-- (DROP INDEX de unicidade e DROP NOT NULL), operações que nunca falham por
-- conteúdo pré-existente nem descartam dado.
--
-- `ProjectPlan.meetingId` continua preenchido nos projetos antigos, como
-- legado de origem. O vínculo vivo passa a ser `Meeting.projectPlanId`, e o
-- backfill no fim deste arquivo copia a relação existente para o lado novo.

-- CreateEnum
CREATE TYPE "ProjectPlanOrigin" AS ENUM ('MANUAL', 'MEETING', 'TICKET');

-- DropIndex
-- Era o que impedia "várias reuniões no mesmo projeto".
DROP INDEX "ProjectPlan_meetingId_key";

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "projectPlanId" TEXT;

-- AlterTable
-- `origin` entra com DEFAULT 'MEETING': enquanto `meetingId` era NOT NULL,
-- todo projeto vinha de reunião POR CONSTRUÇÃO, então o default é o valor
-- historicamente correto para 100% das linhas existentes.
ALTER TABLE "ProjectPlan" ADD COLUMN     "objective" TEXT,
ADD COLUMN     "origin" "ProjectPlanOrigin" NOT NULL DEFAULT 'MEETING',
ALTER COLUMN "meetingId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "projectPlanStageId" TEXT;

-- CreateIndex
CREATE INDEX "Meeting_projectPlanId_idx" ON "Meeting"("projectPlanId");

-- CreateIndex
CREATE INDEX "ProjectPlan_tenantId_space_status_idx" ON "ProjectPlan"("tenantId", "space", "status");

-- CreateIndex
CREATE INDEX "Task_projectPlanStageId_idx" ON "Task"("projectPlanStageId");

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_projectPlanId_fkey" FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill do vínculo para o lado novo.
--
-- Roda DEPOIS da foreign key de propósito: assim o próprio banco valida cada
-- id copiado. Se esta migration escrevesse um id inexistente, ela falharia
-- aqui em voz alta em vez de gravar lixo em silêncio.
--
-- Idempotente pelo `IS NULL`: reexecutar não sobrescreve vínculo já ajustado
-- à mão. Reuniões soft-deletadas também são migradas — o histórico do projeto
-- não pode perder de onde ele veio.
UPDATE "Meeting" m
SET "projectPlanId" = p."id"
FROM "ProjectPlan" p
WHERE p."meetingId" = m."id"
  AND m."projectPlanId" IS NULL;
