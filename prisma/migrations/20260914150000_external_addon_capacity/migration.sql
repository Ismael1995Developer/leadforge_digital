-- Modelo de agência: uma assinatura do fornecedor atende vários clientes até o
-- teto do plano. Somente colunas/valores novos e nullable — nenhum dado
-- existente é alterado, e os modos de cobrança atuais seguem intactos.
ALTER TYPE "ExternalAddonCostBillingMode" ADD VALUE IF NOT EXISTS 'MONTHLY_FIXED_WITH_CAPACITY';

CREATE TYPE "ExternalAddonCapacityUnit" AS ENUM ('CHANNEL', 'CLIENT', 'SEAT');

ALTER TABLE "ExternalAddon" ADD COLUMN "planName" TEXT;
ALTER TABLE "ExternalAddon" ADD COLUMN "capacityUnits" INTEGER;
ALTER TABLE "ExternalAddon" ADD COLUMN "capacityUnit" "ExternalAddonCapacityUnit";

-- Receita atribuída ao add-on, congelada na assinatura do contrato. Nulo nos
-- registros anteriores: conta como não apurado, nunca como receita zero real.
ALTER TABLE "ClientFeatureEntitlement" ADD COLUMN "attributedMonthlyPrice" DECIMAL(12,2);
