-- Feature-017.2 — tenant operacional por organização SaaS (D33).
-- Aditiva: coluna nula, índice único e FK. Nenhuma linha existente muda; as
-- organizações já criadas ficam com NULL e recebem o tenant quando o titular
-- repete o POST /concluir (idempotente), sem backfill em lote.
-- RESTRICT: não se apaga um tenant que tem organização.

ALTER TABLE "SaasOrganization" ADD COLUMN "tenantId" TEXT;

CREATE UNIQUE INDEX "SaasOrganization_tenantId_key" ON "SaasOrganization"("tenantId");

ALTER TABLE "SaasOrganization"
  ADD CONSTRAINT "SaasOrganization_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
