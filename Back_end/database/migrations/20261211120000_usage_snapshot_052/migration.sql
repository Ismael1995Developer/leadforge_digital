-- Feature-052.1 — foto dos fatos de uso do LegisPro lida pela ponte.
-- Aditiva: tabela nova, nada existente muda.
CREATE TABLE "SaasProductUsageSnapshot" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "facts" JSONB NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaasProductUsageSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasProductUsageSnapshot_organizationId_productKey_key"
  ON "SaasProductUsageSnapshot"("organizationId", "productKey");

ALTER TABLE "SaasProductUsageSnapshot"
  ADD CONSTRAINT "SaasProductUsageSnapshot_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
