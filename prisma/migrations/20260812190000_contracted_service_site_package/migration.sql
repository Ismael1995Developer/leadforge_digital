-- Combos Site: checkout Mercado Pago passa a registrar o "serviço
-- contratado" (ContractedService) em vez de criar um card de CRM (Deal) —
-- compra confirmada não é lead precisando de atendimento comercial. 100%
-- aditivo: todas as colunas novas são nullable, nenhuma linha existente é
-- tocada.

-- AlterTable
ALTER TABLE "ContractedService" ADD COLUMN     "sitePackageId" TEXT,
ADD COLUMN     "price" DECIMAL(10,2),
ADD COLUMN     "pricePeriod" "SitePackageBillingPeriod",
ADD COLUMN     "paymentReference" TEXT,
ADD COLUMN     "origin" TEXT;

-- CreateIndex
CREATE INDEX "ContractedService_paymentReference_idx" ON "ContractedService"("paymentReference");

-- CreateIndex
CREATE INDEX "ContractedService_sitePackageId_idx" ON "ContractedService"("sitePackageId");
