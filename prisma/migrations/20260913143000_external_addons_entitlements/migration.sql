-- Generic commercial catalogue for paid external capabilities.
CREATE TYPE "ExternalAddonCostBillingMode" AS ENUM (
  'MONTHLY_FIXED',
  'PER_CLIENT_MONTHLY',
  'PER_UNIT_MONTHLY',
  'ONE_TIME'
);

CREATE TYPE "ExternalAddonSaleMode" AS ENUM ('INCLUDED', 'OPTIONAL');

CREATE TYPE "FeatureEntitlementSourceType" AS ENUM (
  'SERVICE',
  'COMBO',
  'DIRECT'
);

CREATE TABLE "ExternalAddon" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL DEFAULT 'marketing',
  "internalName" TEXT NOT NULL,
  "commercialName" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT,
  "provider" TEXT NOT NULL,
  "featureKey" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "costAmount" DECIMAL(12,2) NOT NULL,
  "costCurrency" VARCHAR(3) NOT NULL DEFAULT 'BRL',
  "exchangeRateToBRL" DECIMAL(18,6) NOT NULL DEFAULT 1,
  "costBillingMode" "ExternalAddonCostBillingMode" NOT NULL,
  "targetMarginPercent" DECIMAL(5,2) NOT NULL,
  "suggestedPrice" DECIMAL(12,2) NOT NULL,
  "manualSalePrice" DECIMAL(12,2),
  "saleBillingPeriod" "SitePackageBillingPeriod" NOT NULL DEFAULT 'MONTHLY',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExternalAddon_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ServiceExternalAddon" (
  "tenantId" TEXT NOT NULL,
  "space" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "externalAddonId" TEXT NOT NULL,
  "saleMode" "ExternalAddonSaleMode" NOT NULL DEFAULT 'OPTIONAL',
  "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceExternalAddon_pkey" PRIMARY KEY ("serviceId", "externalAddonId")
);

CREATE TABLE "ComboExternalAddon" (
  "tenantId" TEXT NOT NULL,
  "space" TEXT NOT NULL,
  "comboId" TEXT NOT NULL,
  "externalAddonId" TEXT NOT NULL,
  "saleMode" "ExternalAddonSaleMode" NOT NULL DEFAULT 'OPTIONAL',
  "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ComboExternalAddon_pkey" PRIMARY KEY ("comboId", "externalAddonId")
);

CREATE TABLE "ClientFeatureEntitlement" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL DEFAULT 'marketing',
  "clientId" TEXT NOT NULL,
  "externalAddonId" TEXT NOT NULL,
  "featureKey" TEXT NOT NULL,
  "sourceType" "FeatureEntitlementSourceType" NOT NULL,
  "sourceId" TEXT NOT NULL,
  "contractId" TEXT NOT NULL,
  "proposalId" TEXT,
  "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClientFeatureEntitlement_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Contract" ADD COLUMN "externalAddonsSnapshot" JSONB;

CREATE UNIQUE INDEX "ExternalAddon_tenantId_space_slug_key"
  ON "ExternalAddon"("tenantId", "space", "slug");
CREATE UNIQUE INDEX "ExternalAddon_tenantId_space_featureKey_key"
  ON "ExternalAddon"("tenantId", "space", "featureKey");
CREATE INDEX "ExternalAddon_tenantId_space_active_idx"
  ON "ExternalAddon"("tenantId", "space", "active");
CREATE INDEX "ServiceExternalAddon_tenantId_space_externalAddonId_idx"
  ON "ServiceExternalAddon"("tenantId", "space", "externalAddonId");
CREATE INDEX "ComboExternalAddon_tenantId_space_externalAddonId_idx"
  ON "ComboExternalAddon"("tenantId", "space", "externalAddonId");
CREATE UNIQUE INDEX "ClientFeatureEntitlement_source_key"
  ON "ClientFeatureEntitlement"("tenantId", "space", "clientId", "featureKey", "contractId", "sourceType", "sourceId");
CREATE INDEX "ClientFeatureEntitlement_access_idx"
  ON "ClientFeatureEntitlement"("tenantId", "space", "clientId", "featureKey", "active");
CREATE INDEX "ClientFeatureEntitlement_contractId_active_idx"
  ON "ClientFeatureEntitlement"("contractId", "active");

ALTER TABLE "ServiceExternalAddon"
  ADD CONSTRAINT "ServiceExternalAddon_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceExternalAddon"
  ADD CONSTRAINT "ServiceExternalAddon_externalAddonId_fkey"
  FOREIGN KEY ("externalAddonId") REFERENCES "ExternalAddon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ComboExternalAddon"
  ADD CONSTRAINT "ComboExternalAddon_comboId_fkey"
  FOREIGN KEY ("comboId") REFERENCES "Combo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ComboExternalAddon"
  ADD CONSTRAINT "ComboExternalAddon_externalAddonId_fkey"
  FOREIGN KEY ("externalAddonId") REFERENCES "ExternalAddon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientFeatureEntitlement"
  ADD CONSTRAINT "ClientFeatureEntitlement_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientFeatureEntitlement"
  ADD CONSTRAINT "ClientFeatureEntitlement_externalAddonId_fkey"
  FOREIGN KEY ("externalAddonId") REFERENCES "ExternalAddon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientFeatureEntitlement"
  ADD CONSTRAINT "ClientFeatureEntitlement_contractId_fkey"
  FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
