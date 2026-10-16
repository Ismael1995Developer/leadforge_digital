-- PR 4E.7: direito contratado por compra self-service (sem contrato).
-- Aditiva: relaxa a FK, acrescenta uma origem e um índice parcial; nenhuma
-- linha existente muda (todas têm contractId e origem SERVICE/COMBO/DIRECT).

-- AlterEnum
ALTER TYPE "FeatureEntitlementSourceType" ADD VALUE 'SITE_PACKAGE';

-- AlterTable
ALTER TABLE "ClientFeatureEntitlement" ALTER COLUMN "contractId" DROP NOT NULL;

-- Unicidade da concessão SEM contrato. A unique existente inclui `contractId`
-- e, com NULL, o Postgres trata as linhas como distintas — sem este índice dois
-- webhooks concorrentes concederiam o mesmo direito duas vezes. Índice parcial:
-- não existe na linguagem do schema Prisma (fica só na migration).
CREATE UNIQUE INDEX "ClientFeatureEntitlement_site_package_key"
  ON "ClientFeatureEntitlement" ("tenantId", "space", "clientId", "featureKey", "sourceType", "sourceId")
  WHERE "contractId" IS NULL;
