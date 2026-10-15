-- PR 4D.2 — apuração mensal do custo Bolten (informação analítica, nunca contábil).
--
-- Tabela nova e aditiva, sem backfill. Uma linha por competência ("YYYY-MM") ×
-- cliente × add-on; o custo unitário é congelado no fechamento. O custo REAL
-- continua sendo a Invoice PAYABLE da competência (ferramenta "Repasse
-- Bolten"): esta tabela só aponta para ela (`realPayableInvoiceId`, soft FK) e
-- guarda o rateio. Não cria Invoice nem altera nenhuma existente.
CREATE TABLE "ExternalAddonCostAccrual" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "competence" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "externalAddonId" TEXT NOT NULL,
    "featureKey" TEXT NOT NULL,
    "billingMode" "ExternalAddonCostBillingMode" NOT NULL,
    "unitDays" DECIMAL(10,2) NOT NULL,
    "activeDays" INTEGER NOT NULL,
    "offDays" INTEGER NOT NULL,
    "daysInMonth" INTEGER NOT NULL,
    "unitCostSnapshot" DECIMAL(12,2) NOT NULL,
    "forecastAmount" DECIMAL(12,2) NOT NULL,
    "realAmount" DECIMAL(12,2),
    "realPayableInvoiceId" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalAddonCostAccrual_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExternalAddonCostAccrual_competence_key"
  ON "ExternalAddonCostAccrual"("tenantId", "space", "competence", "clientId", "externalAddonId");
CREATE INDEX "ExternalAddonCostAccrual_tenantId_space_competence_idx"
  ON "ExternalAddonCostAccrual"("tenantId", "space", "competence");
CREATE INDEX "ExternalAddonCostAccrual_realPayableInvoiceId_idx"
  ON "ExternalAddonCostAccrual"("realPayableInvoiceId");

ALTER TABLE "ExternalAddonCostAccrual"
  ADD CONSTRAINT "ExternalAddonCostAccrual_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExternalAddonCostAccrual"
  ADD CONSTRAINT "ExternalAddonCostAccrual_externalAddonId_fkey"
  FOREIGN KEY ("externalAddonId") REFERENCES "ExternalAddon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
