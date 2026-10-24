-- Seleção de projeto no portal público de chamados (MyFamily).
--
-- Aditiva: duas colunas no ProjectPlan e uma no Ticket, todas anuláveis ou
-- com default. Nenhuma linha muda de comportamento:
-- - `ticketPortalVisible` nasce false — nenhum projeto aparece no portal sem
--   o admin liberar;
-- - `ticketPortalRef` fica NULL até a primeira liberação (referência opaca,
--   para o navegador nunca receber o id interno);
-- - `requestedProjectPlanId` fica NULL nos chamados existentes: nenhum dado
--   antigo diz qual projeto o solicitante escolheu num select que não existia.
--
-- `requestedProjectPlanId` é só o PEDIDO do solicitante. O vínculo real
-- continua em `Ticket.projectPlanId`, gravado apenas na aprovação interna.

-- AlterTable
ALTER TABLE "ProjectPlan" ADD COLUMN     "ticketPortalRef" TEXT,
ADD COLUMN     "ticketPortalVisible" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "requestedProjectPlanId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPlan_ticketPortalRef_key" ON "ProjectPlan"("ticketPortalRef");

-- CreateIndex
CREATE INDEX "Ticket_requestedProjectPlanId_idx" ON "Ticket"("requestedProjectPlanId");

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_requestedProjectPlanId_fkey" FOREIGN KEY ("requestedProjectPlanId") REFERENCES "ProjectPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
