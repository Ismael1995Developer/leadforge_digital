-- Logos de clientes exibidos na faixa de credibilidade de <ProvaSocial />
-- (LP /crm-whatsapp-ia), editável em Comercial > Website. Tabela nova,
-- 100% aditiva.

-- CreateTable
CREATE TABLE "ClientLogo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "nome" TEXT NOT NULL,
    "logoPath" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientLogo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientLogo_tenantId_space_active_sortOrder_idx" ON "ClientLogo"("tenantId", "space", "active", "sortOrder");
