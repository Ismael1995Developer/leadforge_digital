-- A5.6: revisão do estado comercial enviado ao LegisPro (syncedAt confiável).
-- Aditiva: uma tabela nova; nenhum registro existente muda.
-- CreateTable
CREATE TABLE "SaasLegisproSyncRevision" (
    "organizationId" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "revisionAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasLegisproSyncRevision_pkey" PRIMARY KEY ("organizationId")
);

-- AddForeignKey
ALTER TABLE "SaasLegisproSyncRevision" ADD CONSTRAINT "SaasLegisproSyncRevision_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
