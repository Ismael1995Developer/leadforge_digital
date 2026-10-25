-- M7/M8: proposta de consolidacao de faturas e marca de divida transferida.
-- Aditiva. Nenhuma fatura existente e alterada. A emissao fica atras da flag
-- INVOICE_CONSOLIDATION_ENABLED (desligada por padrao).
-- Rollback: DROP TABLE "InvoiceConsolidation"; DROP TYPE
-- "InvoiceConsolidationStatus"; DROP INDEX "Invoice_consolidatedIntoId_idx";
-- ALTER TABLE "Invoice" DROP COLUMN "consolidatedIntoId";
-- (so se nenhuma consolidacao tiver sido executada; caso contrario, reverter
-- pelo proprio sistema antes).

CREATE TYPE "InvoiceConsolidationStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXPIRED', 'EXECUTED');

ALTER TABLE "Invoice" ADD COLUMN "consolidatedIntoId" TEXT;
CREATE INDEX "Invoice_consolidatedIntoId_idx" ON "Invoice"("consolidatedIntoId");

CREATE TABLE "InvoiceConsolidation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "status" "InvoiceConsolidationStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "sourceInvoiceIds" TEXT[],
    "snapshot" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "executedById" TEXT,
    "executedAt" TIMESTAMP(3),
    "resultInvoiceId" TEXT,
    "revertedAt" TIMESTAMP(3),
    "revertedById" TEXT,
    "revertReason" TEXT,
    "expiredAt" TIMESTAMP(3),
    "expiredReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceConsolidation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InvoiceConsolidation_resultInvoiceId_key" ON "InvoiceConsolidation"("resultInvoiceId");
CREATE INDEX "InvoiceConsolidation_tenantId_space_clientId_status_idx" ON "InvoiceConsolidation"("tenantId", "space", "clientId", "status");

-- No maximo UMA proposta aberta por cliente (nao representavel no schema Prisma).
CREATE UNIQUE INDEX "InvoiceConsolidation_open_per_client_key"
  ON "InvoiceConsolidation" ("tenantId", "space", "clientId")
  WHERE "status" IN ('PENDING_APPROVAL', 'APPROVED');
