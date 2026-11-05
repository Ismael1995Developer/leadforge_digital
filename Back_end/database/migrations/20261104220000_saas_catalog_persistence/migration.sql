-- Catálogo SaaS: tabelas novas. Nenhuma tabela existente é alterada.
-- Organização SaaS não é Tenant, Client nem Invoice.
-- Pacote pago desta fase é simulado. Histórico e snapshot publicado não mudam.

CREATE TYPE "SaasPaidStanding" AS ENUM (
  'active',
  'past_due',
  'cancel_at_period_end',
  'read_only',
  'suspended',
  'ended',
  'refunded'
);

CREATE TYPE "SaasPackageCode" AS ENUM ('plus', 'premium');

CREATE TYPE "SaasAddonStack" AS ENUM ('grant', 'add');

CREATE TABLE "SaasOrganization" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasOrganization_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasProduct" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasProduct_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasProduct_key_key" ON "SaasProduct"("key");

CREATE TABLE "SaasModule" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasModule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasModule_productId_key_key" ON "SaasModule"("productId", "key");

CREATE TABLE "SaasOfferVersion" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "limitsApproved" BOOLEAN NOT NULL,
  "publishedAt" TIMESTAMP(3),
  "snapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasOfferVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasOfferVersion_productId_versionNumber_key"
  ON "SaasOfferVersion"("productId", "versionNumber");

ALTER TABLE "SaasOfferVersion"
  ADD CONSTRAINT "SaasOfferVersion_version_positive"
  CHECK ("versionNumber" > 0);

ALTER TABLE "SaasOfferVersion"
  ADD CONSTRAINT "SaasOfferVersion_publish_requires_approved_limits"
  CHECK ("publishedAt" IS NULL OR "limitsApproved" = true);

CREATE TABLE "SaasOrganizationProduct" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "offerVersionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasOrganizationProduct_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasOrganizationProduct_organizationId_productId_key"
  ON "SaasOrganizationProduct"("organizationId", "productId");

CREATE INDEX "SaasOrganizationProduct_productId_idx"
  ON "SaasOrganizationProduct"("productId");

CREATE INDEX "SaasOrganizationProduct_offerVersionId_idx"
  ON "SaasOrganizationProduct"("offerVersionId");

CREATE TABLE "SaasPromotionGrant" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "offerVersionId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasPromotionGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasPromotionGrant_organizationId_productId_key"
  ON "SaasPromotionGrant"("organizationId", "productId");

CREATE INDEX "SaasPromotionGrant_productId_idx" ON "SaasPromotionGrant"("productId");

CREATE INDEX "SaasPromotionGrant_offerVersionId_idx"
  ON "SaasPromotionGrant"("offerVersionId");

ALTER TABLE "SaasPromotionGrant"
  ADD CONSTRAINT "SaasPromotionGrant_ends_after_start"
  CHECK ("endsAt" > "startsAt");

CREATE TABLE "SaasPackageAssignment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "offerVersionId" TEXT NOT NULL,
  "packageCode" "SaasPackageCode" NOT NULL,
  "standing" "SaasPaidStanding" NOT NULL,
  "periodEndsAt" TIMESTAMP(3),
  "simulated" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasPackageAssignment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaasPackageAssignment_organizationId_productId_idx"
  ON "SaasPackageAssignment"("organizationId", "productId");

CREATE INDEX "SaasPackageAssignment_productId_idx"
  ON "SaasPackageAssignment"("productId");

CREATE INDEX "SaasPackageAssignment_offerVersionId_idx"
  ON "SaasPackageAssignment"("offerVersionId");

ALTER TABLE "SaasPackageAssignment"
  ADD CONSTRAINT "SaasPackageAssignment_simulated_only"
  CHECK ("simulated" = true);

-- Um pacote em vigor por organização e produto. Encerrado não ocupa a vaga.
CREATE UNIQUE INDEX "SaasPackageAssignment_one_in_force_idx"
  ON "SaasPackageAssignment"("organizationId", "productId")
  WHERE "standing" IN (
    'active'::"SaasPaidStanding",
    'past_due'::"SaasPaidStanding",
    'cancel_at_period_end'::"SaasPaidStanding",
    'read_only'::"SaasPaidStanding"
  );

CREATE TABLE "SaasAddonGrant" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "offerVersionId" TEXT NOT NULL,
  "moduleKey" TEXT NOT NULL,
  "stack" "SaasAddonStack" NOT NULL,
  "metric" TEXT,
  "amount" INTEGER,
  "standing" "SaasPaidStanding" NOT NULL,
  "periodEndsAt" TIMESTAMP(3),
  "idempotencyKey" TEXT NOT NULL,
  "simulated" BOOLEAN NOT NULL DEFAULT true,
  "moduleSnapshot" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasAddonGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasAddonGrant_idempotencyKey_key"
  ON "SaasAddonGrant"("idempotencyKey");

CREATE INDEX "SaasAddonGrant_organizationId_productId_idx"
  ON "SaasAddonGrant"("organizationId", "productId");

CREATE INDEX "SaasAddonGrant_productId_idx" ON "SaasAddonGrant"("productId");

CREATE INDEX "SaasAddonGrant_offerVersionId_idx"
  ON "SaasAddonGrant"("offerVersionId");

ALTER TABLE "SaasAddonGrant"
  ADD CONSTRAINT "SaasAddonGrant_simulated_only"
  CHECK ("simulated" = true);

ALTER TABLE "SaasAddonGrant"
  ADD CONSTRAINT "SaasAddonGrant_shape" CHECK (
    (
      "stack" = 'grant'::"SaasAddonStack"
      AND "moduleSnapshot" IS NOT NULL
      AND "metric" IS NULL
      AND "amount" IS NULL
    )
    OR (
      "stack" = 'add'::"SaasAddonStack"
      AND "moduleSnapshot" IS NULL
      AND "metric" IS NOT NULL
      AND "amount" IS NOT NULL
      AND "amount" > 0
    )
  );

CREATE UNIQUE INDEX "SaasAddonGrant_one_grant_in_force_idx"
  ON "SaasAddonGrant"("organizationId", "productId", "moduleKey")
  WHERE "stack" = 'grant'::"SaasAddonStack"
    AND "standing" IN (
      'active'::"SaasPaidStanding",
      'past_due'::"SaasPaidStanding",
      'cancel_at_period_end'::"SaasPaidStanding",
      'read_only'::"SaasPaidStanding"
    );

CREATE TABLE "SaasGrantEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasGrantEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaasGrantEvent_organizationId_productId_createdAt_idx"
  ON "SaasGrantEvent"("organizationId", "productId", "createdAt");

CREATE INDEX "SaasGrantEvent_productId_idx" ON "SaasGrantEvent"("productId");

ALTER TABLE "SaasModule"
  ADD CONSTRAINT "SaasModule_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasOfferVersion"
  ADD CONSTRAINT "SaasOfferVersion_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasOrganizationProduct"
  ADD CONSTRAINT "SaasOrganizationProduct_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasOrganizationProduct"
  ADD CONSTRAINT "SaasOrganizationProduct_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasOrganizationProduct"
  ADD CONSTRAINT "SaasOrganizationProduct_offerVersionId_fkey"
  FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPromotionGrant"
  ADD CONSTRAINT "SaasPromotionGrant_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPromotionGrant"
  ADD CONSTRAINT "SaasPromotionGrant_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPromotionGrant"
  ADD CONSTRAINT "SaasPromotionGrant_offerVersionId_fkey"
  FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPackageAssignment"
  ADD CONSTRAINT "SaasPackageAssignment_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPackageAssignment"
  ADD CONSTRAINT "SaasPackageAssignment_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPackageAssignment"
  ADD CONSTRAINT "SaasPackageAssignment_offerVersionId_fkey"
  FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasAddonGrant"
  ADD CONSTRAINT "SaasAddonGrant_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasAddonGrant"
  ADD CONSTRAINT "SaasAddonGrant_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasAddonGrant"
  ADD CONSTRAINT "SaasAddonGrant_offerVersionId_fkey"
  FOREIGN KEY ("offerVersionId") REFERENCES "SaasOfferVersion"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasGrantEvent"
  ADD CONSTRAINT "SaasGrantEvent_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasGrantEvent"
  ADD CONSTRAINT "SaasGrantEvent_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Concessão só aponta para a versão já ligada à organização.
CREATE OR REPLACE FUNCTION saas_grant_version_matches()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound text;
BEGIN
  SELECT "offerVersionId" INTO bound
  FROM "SaasOrganizationProduct"
  WHERE "organizationId" = NEW."organizationId"
    AND "productId" = NEW."productId";
  IF bound IS NULL OR bound IS DISTINCT FROM NEW."offerVersionId" THEN
    RAISE EXCEPTION 'saas_version_mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_promotion_version_matches
  BEFORE INSERT ON "SaasPromotionGrant"
  FOR EACH ROW EXECUTE FUNCTION saas_grant_version_matches();

CREATE TRIGGER saas_package_version_matches
  BEFORE INSERT ON "SaasPackageAssignment"
  FOR EACH ROW EXECUTE FUNCTION saas_grant_version_matches();

CREATE TRIGGER saas_addon_version_matches
  BEFORE INSERT ON "SaasAddonGrant"
  FOR EACH ROW EXECUTE FUNCTION saas_grant_version_matches();

-- UPDATE sempre recusado. DELETE só com saas.maintenance=on, na mesma transação.
CREATE OR REPLACE FUNCTION saas_reject_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('saas.maintenance', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'saas_immutable: % em %', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER saas_offer_version_immutable
  BEFORE UPDATE OR DELETE ON "SaasOfferVersion"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

CREATE TRIGGER saas_organization_product_immutable
  BEFORE UPDATE OR DELETE ON "SaasOrganizationProduct"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

CREATE TRIGGER saas_promotion_immutable
  BEFORE UPDATE OR DELETE ON "SaasPromotionGrant"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

CREATE TRIGGER saas_grant_event_immutable
  BEFORE UPDATE OR DELETE ON "SaasGrantEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_reject_mutation();

CREATE OR REPLACE FUNCTION saas_protect_assignment_identity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
    OR NEW."packageCode" IS DISTINCT FROM OLD."packageCode"
    OR NEW."simulated" IS DISTINCT FROM OLD."simulated"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_assignment_identity'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_package_identity
  BEFORE UPDATE ON "SaasPackageAssignment"
  FOR EACH ROW EXECUTE FUNCTION saas_protect_assignment_identity();

CREATE OR REPLACE FUNCTION saas_protect_addon_identity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."offerVersionId" IS DISTINCT FROM OLD."offerVersionId"
    OR NEW."moduleKey" IS DISTINCT FROM OLD."moduleKey"
    OR NEW."stack" IS DISTINCT FROM OLD."stack"
    OR NEW."metric" IS DISTINCT FROM OLD."metric"
    OR NEW."amount" IS DISTINCT FROM OLD."amount"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."simulated" IS DISTINCT FROM OLD."simulated"
    OR NEW."moduleSnapshot" IS DISTINCT FROM OLD."moduleSnapshot"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'saas_addon_identity'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER saas_addon_identity
  BEFORE UPDATE ON "SaasAddonGrant"
  FOR EACH ROW EXECUTE FUNCTION saas_protect_addon_identity();
