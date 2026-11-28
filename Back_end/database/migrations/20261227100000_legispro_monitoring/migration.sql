-- Feature-063: gestão operacional do monitoramento SIJ do LegisPro.
-- Só ADITIVA: valor novo no enum de categorias de suporte (usado só pelo
-- sistema) e a tabela LegisproMonitoringRequest. Nenhum dado existente muda.
-- Rollback: DROP TABLE "LegisproMonitoringRequest"; (o valor do enum pode
-- ficar: não é usado por nenhuma linha antiga).

-- AlterEnum
ALTER TYPE "SaasSupportCategory" ADD VALUE 'LEGAL_MONITORING';

-- CreateTable
CREATE TABLE "LegisproMonitoringRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "legisproRequestId" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "professionalName" TEXT,
    "oabUf" TEXT NOT NULL,
    "oabNumber" TEXT NOT NULL,
    "legisproOabStatus" TEXT,
    "packageCode" TEXT,
    "paymentStatus" TEXT NOT NULL,
    "requesterName" TEXT,
    "requesterEmail" TEXT,
    "retroKind" TEXT,
    "retroMonths" INTEGER,
    "retroStatus" TEXT,
    "retroServiceOrderId" TEXT,
    "slaDueAt" TIMESTAMP(3) NOT NULL,
    "slaStage" TEXT NOT NULL DEFAULT 'OK',
    "supportRequestId" TEXT,
    "pendingAction" JSONB,
    "actionSeq" INTEGER NOT NULL DEFAULT 0,
    "actionAttempts" INTEGER NOT NULL DEFAULT 0,
    "actionNextAt" TIMESTAMP(3),
    "lastError" TEXT,
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "LegisproMonitoringRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LegisproMonitoringRequest_idempotencyKey_key" ON "LegisproMonitoringRequest"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "LegisproMonitoringRequest_retroServiceOrderId_key" ON "LegisproMonitoringRequest"("retroServiceOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "LegisproMonitoringRequest_supportRequestId_key" ON "LegisproMonitoringRequest"("supportRequestId");

-- CreateIndex
CREATE INDEX "LegisproMonitoringRequest_status_slaDueAt_idx" ON "LegisproMonitoringRequest"("status", "slaDueAt");

-- CreateIndex
CREATE INDEX "LegisproMonitoringRequest_actionNextAt_idx" ON "LegisproMonitoringRequest"("actionNextAt");

-- CreateIndex
CREATE INDEX "LegisproMonitoringRequest_organizationId_oabUf_oabNumber_idx" ON "LegisproMonitoringRequest"("organizationId", "oabUf", "oabNumber");

-- CreateIndex
CREATE UNIQUE INDEX "LegisproMonitoringRequest_organizationId_legisproRequestId_key" ON "LegisproMonitoringRequest"("organizationId", "legisproRequestId");

-- AddForeignKey
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_supportRequestId_fkey" FOREIGN KEY ("supportRequestId") REFERENCES "SaasSupportRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_retroServiceOrderId_fkey" FOREIGN KEY ("retroServiceOrderId") REFERENCES "SaasServiceOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Uma ativação em aberto por organização + OAB (envio repetido não duplica).
CREATE UNIQUE INDEX "LegisproMonitoringRequest_one_open_activation"
  ON "LegisproMonitoringRequest"("organizationId", "oabUf", "oabNumber")
  WHERE "operation" = 'ACTIVATE'
    AND "status" IN ('NEW', 'IN_PROGRESS', 'WAITING_INFO', 'REGISTERED_AT_VENDOR');

ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_operation_check"
  CHECK ("operation" IN ('ACTIVATE', 'DEACTIVATE'));
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_status_check"
  CHECK ("status" IN ('NEW', 'IN_PROGRESS', 'WAITING_INFO', 'REGISTERED_AT_VENDOR', 'ACTIVATED', 'DEACTIVATED', 'FAILED', 'SUSPENDED', 'CANCELLED'));
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_sla_check"
  CHECK ("slaStage" IN ('OK', 'NEAR', 'LATE'));
ALTER TABLE "LegisproMonitoringRequest" ADD CONSTRAINT "LegisproMonitoringRequest_oab_check"
  CHECK ("oabUf" ~ '^[A-Z]{2}$' AND "oabNumber" ~ '^[1-9][0-9]{0,6}$');
