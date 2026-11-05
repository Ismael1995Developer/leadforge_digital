-- Provisão Free + promoção. Tabela nova. Nenhuma tabela existente é alterada.
-- A função saas_reject_mutation já existe na migration do catálogo.

CREATE TABLE "SaasProvision" (
  "id" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "offerVersionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasProvision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasProvision_idempotencyKey_key"
  ON "SaasProvision"("idempotencyKey");

CREATE INDEX "SaasProvision_organizationId_idx"
  ON "SaasProvision"("organizationId");

CREATE INDEX "SaasProvision_productId_idx"
  ON "SaasProvision"("productId");

CREATE INDEX "SaasProvision_offerVersionId_idx"
  ON "SaasProvision"("offerVersionId");

ALTER TABLE "SaasProvision"
  ADD CONSTRAINT "SaasProvision_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasProvision"
  ADD CONSTRAINT "SaasProvision_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasProvision"
  ADD CONSTRAINT "SaasProvision_offerVersionId_fkey"
  FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER saas_provision_immutable
  BEFORE UPDATE OR DELETE ON "SaasProvision"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();
