-- PR10: contexto comercial opcional em Meeting (clientId FK real, dealId
-- soft-FK — mesmo padrão de Task.clientId/Task.dealId). Aditiva: colunas
-- nullable, sem default, sem backfill — reuniões existentes ficam
-- clientId=null/dealId=null e continuam funcionando exatamente como hoje.
--
-- Gerada manualmente (não via `prisma migrate dev`) porque a migration
-- 20260902170424_fix_proposal_expiration_backfill_cutoff referencia
-- "_prisma_migrations" dentro do próprio SQL, o que quebra a recriação do
-- shadow database do Prisma Migrate (P3006/P1014). SQL abaixo é idêntico
-- ao gerado por `prisma migrate diff --from-url <dev-db> --to-schema-datamodel
-- prisma/schema.prisma --script` contra o banco de dev já atualizado até a
-- migration anterior — não é uma correção de dado, só o caminho de geração.

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "dealId" TEXT;

-- CreateIndex
CREATE INDEX "Meeting_tenantId_space_clientId_idx" ON "Meeting"("tenantId", "space", "clientId");

-- CreateIndex
CREATE INDEX "Meeting_tenantId_space_dealId_idx" ON "Meeting"("tenantId", "space", "dealId");

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
