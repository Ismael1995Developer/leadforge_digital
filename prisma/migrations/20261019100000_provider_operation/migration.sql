-- Provider Framework (PR 5A.3): fila genérica de operações em providers
-- externos (white-label).
--
-- Aditiva: 4 enums e 1 tabela nova. Nenhuma tabela existente é alterada e
-- nenhuma linha é criada aqui — a tabela nasce vazia e só recebe dados quando
-- PROVIDER_OPERATIONS_ENABLED lista uma plataforma (default: vazia).
--
-- O Bolten NÃO usa esta tabela: continua em "BoltenProjectAction" (legado),
-- que converge só no 5B.1.

-- CreateEnum
CREATE TYPE "ProviderOperationKind" AS ENUM ('PROVISION', 'SUSPEND', 'REACTIVATE', 'CANCEL');

-- CreateEnum
CREATE TYPE "ProviderExecutionMode" AS ENUM ('API', 'MANUAL');

-- CreateEnum
CREATE TYPE "ProviderOperationStatus" AS ENUM ('PENDING', 'APPLIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProviderOperationCancelReason" AS ENUM ('SYSTEM_STALE', 'LINK_REMOVED', 'BINDING_CHANGED');

-- CreateTable
CREATE TABLE "ProviderOperation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "dealId" TEXT,
    "platform" "IntegrationPlatform" NOT NULL,
    "integrationId" TEXT,
    "externalRef" TEXT,
    "kind" "ProviderOperationKind" NOT NULL,
    "executionMode" "ProviderExecutionMode" NOT NULL,
    "status" "ProviderOperationStatus" NOT NULL DEFAULT 'PENDING',
    "sequence" INTEGER NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "outcomeUnknown" BOOLEAN NOT NULL DEFAULT false,
    "escalatedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" "ProviderOperationCancelReason",
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProviderOperation_tenantId_dedupKey_key" ON "ProviderOperation"("tenantId", "dedupKey");

-- CreateIndex
CREATE INDEX "ProviderOperation_tenantId_space_status_executionMode_nextA_idx" ON "ProviderOperation"("tenantId", "space", "status", "executionMode", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ProviderOperation_tenantId_space_clientId_platform_sequence_idx" ON "ProviderOperation"("tenantId", "space", "clientId", "platform", "sequence");

-- CreateIndex
CREATE INDEX "ProviderOperation_tenantId_space_platform_externalRef_statu_idx" ON "ProviderOperation"("tenantId", "space", "platform", "externalRef", "status");

-- No máximo UMA operação PENDING por cliente em cada provider (tenant +
-- espaço + cliente + plataforma). Índice único PARCIAL — o Prisma não o
-- expressa no schema (mesmo padrão de "BoltenProjectAction_one_pending_*").
CREATE UNIQUE INDEX "ProviderOperation_one_pending_per_client_key"
ON "ProviderOperation" ("tenantId", "space", "clientId", "platform")
WHERE "status" = 'PENDING';

-- No máximo UMA operação PENDING por CONTA no provider (tenant + espaço +
-- plataforma + externalRef): a operação é executada na conta, e uma conta pode
-- mudar de cliente. PROVISION tem externalRef nulo (a conta ainda não existe)
-- e fica de fora — a unicidade dele é a do índice por cliente acima.
CREATE UNIQUE INDEX "ProviderOperation_one_pending_per_account_key"
ON "ProviderOperation" ("tenantId", "space", "platform", "externalRef")
WHERE "status" = 'PENDING' AND "externalRef" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "ProviderOperation" ADD CONSTRAINT "ProviderOperation_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
