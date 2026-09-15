-- Chamado que ORIGINOU o projeto (MyFamily Fase C2.1).
--
-- Aditiva: uma coluna anulável, índice único e FK. Nenhum projeto existente
-- muda: todos ficam sem origem registrada (`NULL`). Não há backfill porque
-- nenhum dado antigo diz qual chamado originou qual projeto — inventar o
-- vínculo seria pior do que deixá-lo vazio.
--
-- Separado de `Ticket.projectPlanId` de propósito: aquele é o chamado de
-- CORREÇÃO (bug/melhoria no Beta ou na garantia, com efeito em cobrança);
-- este é só rastreabilidade de origem e vale em qualquer etapa.
--
-- O índice único impede um chamado de originar dois projetos (inclusive por
-- duplo clique). `ON DELETE SET NULL`: apagar o chamado não apaga o projeto.

-- AlterTable
ALTER TABLE "ProjectPlan" ADD COLUMN     "originTicketId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPlan_originTicketId_key" ON "ProjectPlan"("originTicketId");

-- AddForeignKey
ALTER TABLE "ProjectPlan" ADD CONSTRAINT "ProjectPlan_originTicketId_fkey" FOREIGN KEY ("originTicketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;
