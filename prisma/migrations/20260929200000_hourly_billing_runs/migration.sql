-- CreateEnum
CREATE TYPE "BillingRunStatus" AS ENUM ('DRAFT', 'FINALIZED', 'INVOICED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BillingRunOrigin" AS ENUM ('MANUAL', 'MONTHLY_AUTO');

-- CreateEnum
CREATE TYPE "BillingLineSource" AS ENUM ('PROJECT_TIME', 'TICKET_TIME', 'BETA_MONITORING_FEE', 'EXTENDED_WARRANTY_FEE');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "billingRunId" TEXT;

-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "hourlyBillingMonthlyDraft" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "BillingRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "periodStartDate" TEXT NOT NULL,
    "periodEndDate" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "BillingRunStatus" NOT NULL DEFAULT 'DRAFT',
    "origin" "BillingRunOrigin" NOT NULL DEFAULT 'MANUAL',
    "projectSeconds" INTEGER NOT NULL DEFAULT 0,
    "ticketSeconds" INTEGER NOT NULL DEFAULT 0,
    "nonBillableSeconds" INTEGER NOT NULL DEFAULT 0,
    "projectAmountCents" INTEGER NOT NULL DEFAULT 0,
    "ticketAmountCents" INTEGER NOT NULL DEFAULT 0,
    "fixedFeesAmountCents" INTEGER NOT NULL DEFAULT 0,
    "totalAmountCents" INTEGER NOT NULL DEFAULT 0,
    "invoiceId" TEXT,
    "createdById" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "finalizedById" TEXT,
    "invoicedAt" TIMESTAMP(3),
    "invoicedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingLine" (
    "id" TEXT NOT NULL,
    "billingRunId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sourceType" "BillingLineSource" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "projectPlanId" TEXT,
    "ticketId" TEXT,
    "taskId" TEXT,
    "performedById" TEXT,
    "description" TEXT NOT NULL,
    "workedSeconds" INTEGER,
    "hourlyRateCents" INTEGER,
    "rateSource" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "amountCents" INTEGER NOT NULL,
    "billable" BOOLEAN NOT NULL,
    "nonBillableReason" TEXT,
    "sourceOccurredAt" TIMESTAMP(3) NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingRun_invoiceId_key" ON "BillingRun"("invoiceId");

-- CreateIndex
CREATE INDEX "BillingRun_tenantId_space_clientId_periodStart_idx" ON "BillingRun"("tenantId", "space", "clientId", "periodStart");

-- CreateIndex
CREATE INDEX "BillingRun_tenantId_space_status_idx" ON "BillingRun"("tenantId", "space", "status");

-- CreateIndex
CREATE INDEX "BillingLine_billingRunId_idx" ON "BillingLine"("billingRunId");

-- CreateIndex
CREATE INDEX "BillingLine_tenantId_sourceType_sourceId_idx" ON "BillingLine"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "BillingLine_tenantId_space_clientId_sourceOccurredAt_idx" ON "BillingLine"("tenantId", "space", "clientId", "sourceOccurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_billingRunId_key" ON "Invoice"("billingRunId");

-- AddForeignKey
ALTER TABLE "BillingRun" ADD CONSTRAINT "BillingRun_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingLine" ADD CONSTRAINT "BillingLine_billingRunId_fkey" FOREIGN KEY ("billingRunId") REFERENCES "BillingRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Uma fonte (entrada de tempo ou taxa fixa de um projeto) só pode estar em UM
-- fechamento ativo. Linhas de fechamento cancelado ganham "releasedAt" e saem
-- do índice, liberando a fonte. Não modelado no schema.prisma (índice parcial).
CREATE UNIQUE INDEX "BillingLine_active_source_key" ON "BillingLine" ("tenantId", "sourceType", "sourceId") WHERE "releasedAt" IS NULL;
