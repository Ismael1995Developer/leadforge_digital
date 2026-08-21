-- Fase 9.3B hardening — troca onDelete: Cascade -> Restrict nas FKs de
-- LaborCostRate/BillableRate. Apagar um User/Task/Contract/Client que tenha
-- taxa financeira associada não pode apagar essa taxa em cascata
-- silenciosamente; o delete passa a ser bloqueado até a taxa ser removida
-- explicitamente. Só dev — não roda em produção por este agente.

-- DropForeignKey
ALTER TABLE "BillableRate" DROP CONSTRAINT "BillableRate_clientId_fkey";

-- DropForeignKey
ALTER TABLE "BillableRate" DROP CONSTRAINT "BillableRate_contractId_fkey";

-- DropForeignKey
ALTER TABLE "BillableRate" DROP CONSTRAINT "BillableRate_taskId_fkey";

-- DropForeignKey
ALTER TABLE "BillableRate" DROP CONSTRAINT "BillableRate_userId_fkey";

-- DropForeignKey
ALTER TABLE "LaborCostRate" DROP CONSTRAINT "LaborCostRate_userId_fkey";

-- AddForeignKey
ALTER TABLE "LaborCostRate" ADD CONSTRAINT "LaborCostRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
