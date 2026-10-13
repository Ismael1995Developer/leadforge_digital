-- Ações manuais no projeto Bolten do cliente (PR 4B.1).
--
-- Aditiva: 3 enums e 1 tabela nova. Nenhuma tabela existente é alterada e
-- nenhuma linha é criada aqui — a tabela nasce vazia. As ações só começam a
-- ser gravadas quando `BOLTEN_PROJECT_ACTIONS_ENABLED=true`, depois de o
-- operador conferir a prévia somente leitura (ver docs/architecture/bolten.md).
--
-- A Bolten não tem API para ativar/desativar projeto: isto é registro de uma
-- ação feita à mão na Área do Parceiro. Nenhuma chamada externa nasce daqui.

-- CreateEnum
CREATE TYPE "BoltenProjectActionType" AS ENUM ('DEACTIVATE_PROJECT', 'REACTIVATE_PROJECT');

-- CreateEnum
CREATE TYPE "BoltenProjectActionStatus" AS ENUM ('PENDING', 'APPLIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BoltenProjectActionCancelReason" AS ENUM ('SYSTEM_STALE', 'LINK_REMOVED', 'PROJECT_CHANGED');

-- CreateTable
CREATE TABLE "BoltenProjectAction" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "externalProjectId" TEXT NOT NULL,
    "action" "BoltenProjectActionType" NOT NULL,
    "status" "BoltenProjectActionStatus" NOT NULL DEFAULT 'PENDING',
    "sequence" INTEGER NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" "BoltenProjectActionCancelReason",
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoltenProjectAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoltenProjectAction_tenantId_space_status_requestedAt_idx" ON "BoltenProjectAction"("tenantId", "space", "status", "requestedAt");

-- CreateIndex
CREATE INDEX "BoltenProjectAction_tenantId_space_clientId_sequence_idx" ON "BoltenProjectAction"("tenantId", "space", "clientId", "sequence");

-- CreateIndex
CREATE INDEX "BoltenProjectAction_tenantId_space_externalProjectId_status_idx" ON "BoltenProjectAction"("tenantId", "space", "externalProjectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BoltenProjectAction_tenantId_dedupKey_key" ON "BoltenProjectAction"("tenantId", "dedupKey");

-- No máximo UMA ação PENDING por cliente (tenant + espaço + cliente). Índice
-- único PARCIAL — o Prisma não o expressa no schema, por isso é SQL direto
-- (mesmo padrão de "ClientIntegration_bolten_project_key").
--
-- Por CLIENTE, e não por integração: `ClientIntegration` tem uma linha por
-- cliente+plataforma, reaproveitada ao trocar de projeto, então integração e
-- cliente são 1:1 — e é o cliente que o ciclo de vida governa. O projeto em si
-- é identificado por "externalProjectId" (snapshot).
CREATE UNIQUE INDEX "BoltenProjectAction_one_pending_per_client_key"
ON "BoltenProjectAction" ("tenantId", "space", "clientId")
WHERE "status" = 'PENDING';

-- AddForeignKey
ALTER TABLE "BoltenProjectAction" ADD CONSTRAINT "BoltenProjectAction_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
