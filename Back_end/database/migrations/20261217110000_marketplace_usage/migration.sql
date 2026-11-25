-- Motor de consumo do Marketplace. Não altera plano, assinatura nem cobrança.
-- Evento de cota só recebe inserção. Cota 0 continua "não incluído".

CREATE TABLE "SaasMarketplaceUsageBalance" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "moduleKey" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "cycleKey" TEXT NOT NULL,
  "included" INTEGER NOT NULL,
  "unlimited" BOOLEAN NOT NULL DEFAULT false,
  "used" INTEGER NOT NULL DEFAULT 0,
  "reserved" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaasMarketplaceUsageBalance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasMarketplaceUsageEvent" (
  "id" TEXT NOT NULL,
  "balanceId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "code" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasMarketplaceUsageEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasMarketplaceUsageBalance_cycle_key"
  ON "SaasMarketplaceUsageBalance"("organizationId", "productKey", "moduleKey", "metric", "cycleKey");
CREATE INDEX "SaasMarketplaceUsageBalance_organizationId_productKey_idx"
  ON "SaasMarketplaceUsageBalance"("organizationId", "productKey");
CREATE UNIQUE INDEX "SaasMarketplaceUsageEvent_idempotencyKey_key"
  ON "SaasMarketplaceUsageEvent"("idempotencyKey");
CREATE INDEX "SaasMarketplaceUsageEvent_balanceId_createdAt_idx"
  ON "SaasMarketplaceUsageEvent"("balanceId", "createdAt");

ALTER TABLE "SaasMarketplaceUsageEvent"
  ADD CONSTRAINT "SaasMarketplaceUsageEvent_balanceId_fkey"
  FOREIGN KEY ("balanceId") REFERENCES "SaasMarketplaceUsageBalance"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasMarketplaceUsageBalance"
  ADD CONSTRAINT "SaasMarketplaceUsageBalance_amounts"
  CHECK (
    "included" >= 0 AND "used" >= 0 AND "reserved" >= 0
    AND "cycleKey" ~ '^[0-9]{4}-[0-9]{2}$'
  );
ALTER TABLE "SaasMarketplaceUsageEvent"
  ADD CONSTRAINT "SaasMarketplaceUsageEvent_shape"
  CHECK (
    "action" IN ('reserve', 'confirm', 'release', 'renew')
    AND "status" IN ('applied', 'rejected')
    AND "amount" >= 0
  );

CREATE TRIGGER saas_marketplace_usage_event_immutable
  BEFORE UPDATE OR DELETE ON "SaasMarketplaceUsageEvent"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_marketplace_usage_event_no_truncate
  BEFORE TRUNCATE ON "SaasMarketplaceUsageEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
