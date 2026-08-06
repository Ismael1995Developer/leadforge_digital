-- CRM Fase 1 (reestruturação de cadastro): contato separado de empresa,
-- responsável/temperatura/probabilidade no negócio, e aba "Tarefas" do
-- detalhe do negócio (Task.dealId). 100% aditivo — nenhuma coluna existente
-- muda de tipo/obrigatoriedade, nenhum dado é reescrito. Client, Deal.stage
-- e Deal.clientId continuam exatamente como antes.

-- CreateEnum
CREATE TYPE "DealTemperature" AS ENUM ('COLD', 'WARM', 'HOT');

-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "assigneeId" TEXT,
ADD COLUMN     "contactId" TEXT,
ADD COLUMN     "probability" INTEGER,
ADD COLUMN     "temperature" "DealTemperature";

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "dealId" TEXT;

-- CreateTable
CREATE TABLE "CrmContact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "phoneSecondary" TEXT,
    "whatsapp" TEXT,
    "role" TEXT,
    "city" TEXT,
    "state" TEXT,
    "notes" TEXT,
    "source" TEXT,
    "consentGiven" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CrmContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmContact_tenantId_space_clientId_idx" ON "CrmContact"("tenantId", "space", "clientId");

-- CreateIndex
CREATE INDEX "CrmContact_tenantId_space_email_idx" ON "CrmContact"("tenantId", "space", "email");

-- CreateIndex
CREATE INDEX "CrmContact_tenantId_space_whatsapp_idx" ON "CrmContact"("tenantId", "space", "whatsapp");

-- CreateIndex
CREATE INDEX "CrmContact_tenantId_space_phone_idx" ON "CrmContact"("tenantId", "space", "phone");

-- CreateIndex
CREATE INDEX "Deal_tenantId_space_assigneeId_idx" ON "Deal"("tenantId", "space", "assigneeId");

-- CreateIndex
CREATE INDEX "Deal_contactId_idx" ON "Deal"("contactId");

-- CreateIndex
CREATE INDEX "Task_dealId_idx" ON "Task"("dealId");

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmContact" ADD CONSTRAINT "CrmContact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

