-- Identidade visual opcional de um Client (co-branding de comunicações:
-- proposta/contrato/cobrança). Mesmo formato de SpaceBrand (data URI no
-- banco), 1:1 com o Client. Tabela nova, 100% aditiva.

-- CreateTable
CREATE TABLE "ClientBrand" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "clientId" TEXT NOT NULL,
    "logoData" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientBrand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientBrand_clientId_key" ON "ClientBrand"("clientId");

-- CreateIndex
CREATE INDEX "ClientBrand_tenantId_idx" ON "ClientBrand"("tenantId");

-- AddForeignKey
ALTER TABLE "ClientBrand" ADD CONSTRAINT "ClientBrand_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
