-- Gestão de Módulos. Aditiva: tabelas novas, sem alterar plano nem assinatura.
-- Versão publicada não se edita nem se apaga. Auditoria só recebe inserção.

CREATE TABLE "SaasMarketplaceModule" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "moduleKey" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "commercialName" TEXT NOT NULL,
  "shortDescription" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "availability" TEXT NOT NULL DEFAULT 'draft',
  "visible" BOOLEAN NOT NULL DEFAULT false,
  "purchasable" BOOLEAN NOT NULL DEFAULT false,
  "featured" BOOLEAN NOT NULL DEFAULT false,
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaasMarketplaceModule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasMarketplaceVersion" (
  "id" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "monthlyCents" INTEGER,
  "yearlyCents" INTEGER,
  "priceStage" TEXT NOT NULL DEFAULT 'draft',
  "limits" JSONB NOT NULL,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasMarketplaceVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasMarketplaceAudit" (
  "id" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasMarketplaceAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasMarketplaceModule_productId_moduleKey_key"
  ON "SaasMarketplaceModule"("productId", "moduleKey");
CREATE UNIQUE INDEX "SaasMarketplaceModule_productId_slug_key"
  ON "SaasMarketplaceModule"("productId", "slug");
CREATE INDEX "SaasMarketplaceModule_productId_availability_idx"
  ON "SaasMarketplaceModule"("productId", "availability");
CREATE UNIQUE INDEX "SaasMarketplaceVersion_moduleId_versionNumber_key"
  ON "SaasMarketplaceVersion"("moduleId", "versionNumber");
CREATE INDEX "SaasMarketplaceVersion_moduleId_status_idx"
  ON "SaasMarketplaceVersion"("moduleId", "status");
CREATE INDEX "SaasMarketplaceAudit_moduleId_createdAt_idx"
  ON "SaasMarketplaceAudit"("moduleId", "createdAt");

ALTER TABLE "SaasMarketplaceModule"
  ADD CONSTRAINT "SaasMarketplaceModule_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasMarketplaceVersion"
  ADD CONSTRAINT "SaasMarketplaceVersion_moduleId_fkey"
  FOREIGN KEY ("moduleId") REFERENCES "SaasMarketplaceModule"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaasMarketplaceAudit"
  ADD CONSTRAINT "SaasMarketplaceAudit_moduleId_fkey"
  FOREIGN KEY ("moduleId") REFERENCES "SaasMarketplaceModule"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasMarketplaceModule"
  ADD CONSTRAINT "SaasMarketplaceModule_availability"
  CHECK ("availability" IN (
    'draft', 'in_development', 'private_beta', 'public_beta', 'coming_soon',
    'published', 'temporarily_unavailable', 'discontinued', 'archived'
  ));
ALTER TABLE "SaasMarketplaceVersion"
  ADD CONSTRAINT "SaasMarketplaceVersion_status"
  CHECK ("status" IN ('draft', 'published'));
ALTER TABLE "SaasMarketplaceVersion"
  ADD CONSTRAINT "SaasMarketplaceVersion_price"
  CHECK (
    "priceStage" IN ('draft', 'internal_test', 'approved')
    AND "versionNumber" >= 1
    AND ("monthlyCents" IS NULL OR "monthlyCents" >= 0)
    AND ("yearlyCents" IS NULL OR "yearlyCents" >= 0)
    AND ("status" <> 'published' OR "publishedAt" IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION saas_marketplace_version_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."status" = 'published' THEN
    RAISE EXCEPTION 'versao comercial publicada e imutavel'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_marketplace_version_guard
  BEFORE UPDATE OR DELETE ON "SaasMarketplaceVersion"
  FOR EACH ROW EXECUTE FUNCTION saas_marketplace_version_guard();
CREATE TRIGGER saas_marketplace_version_no_truncate
  BEFORE TRUNCATE ON "SaasMarketplaceVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

CREATE TRIGGER saas_marketplace_audit_immutable
  BEFORE UPDATE OR DELETE ON "SaasMarketplaceAudit"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_marketplace_audit_no_truncate
  BEFORE TRUNCATE ON "SaasMarketplaceAudit"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
