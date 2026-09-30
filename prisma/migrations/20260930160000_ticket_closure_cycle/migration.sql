-- Tickets 2D: ciclo de encerramento (aceite, contestação, encerramento
-- automático, decisão do gestor e avaliação).
-- Aditiva e sem backfill: chamados existentes ficam sem ciclo e com
-- "closedAt"/"closureReason" NULL. Nenhum status existente muda de sentido.

-- CreateEnum
CREATE TYPE "TicketClosureCycleStatus" AS ENUM ('AWAITING_REQUESTER', 'ACCEPTED', 'CONTESTED', 'AUTO_CLOSED', 'MANAGER_CLOSED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "TicketClosureReason" AS ENUM ('REQUESTER_ACCEPTED', 'NO_REQUESTER_RESPONSE', 'MANAGER_DECISION');

-- CreateEnum
CREATE TYPE "TicketManagerDecision" AS ENUM ('CONFIRM_REOPEN', 'CLOSE');

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closureReason" "TicketClosureReason";

-- CreateTable
CREATE TABLE "TicketClosureCycle" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "status" "TicketClosureCycleStatus" NOT NULL DEFAULT 'AWAITING_REQUESTER',
    "reportSnapshot" JSONB NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedById" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "deadlineAt" TIMESTAMP(3),
    "tokenHash" TEXT,
    "tokenIssuedAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "contestReason" TEXT,
    "previousPriority" "Priority",
    "reopenedAt" TIMESTAMP(3),
    "reopenSlaDueAt" TIMESTAMP(3),
    "managerDecision" "TicketManagerDecision",
    "managerDecisionAt" TIMESTAMP(3),
    "managerDecisionById" TEXT,
    "managerJustification" TEXT,
    "closedAt" TIMESTAMP(3),
    "closureReason" "TicketClosureReason",
    "feedbackTokenHash" TEXT,
    "feedbackTokenIssuedAt" TIMESTAMP(3),
    "feedbackRating" INTEGER,
    "feedbackComment" TEXT,
    "feedbackAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketClosureCycle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TicketClosureCycle_tokenHash_key" ON "TicketClosureCycle"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "TicketClosureCycle_feedbackTokenHash_key" ON "TicketClosureCycle"("feedbackTokenHash");

-- CreateIndex
CREATE INDEX "TicketClosureCycle_tenantId_space_ticketId_idx" ON "TicketClosureCycle"("tenantId", "space", "ticketId");

-- CreateIndex
CREATE INDEX "TicketClosureCycle_status_deadlineAt_idx" ON "TicketClosureCycle"("status", "deadlineAt");

-- CreateIndex
CREATE UNIQUE INDEX "TicketClosureCycle_ticketId_cycle_key" ON "TicketClosureCycle"("ticketId", "cycle");

-- No máximo UM ciclo aguardando resposta por chamado — no banco, não só no
-- código: duas conclusões concorrentes nunca abrem dois pedidos (nem dois
-- tokens ativos) para o mesmo chamado.
CREATE UNIQUE INDEX "TicketClosureCycle_one_awaiting_per_ticket" ON "TicketClosureCycle" ("ticketId") WHERE "status" = 'AWAITING_REQUESTER';

-- Nota de 1 a 5, quando houver.
ALTER TABLE "TicketClosureCycle" ADD CONSTRAINT "TicketClosureCycle_feedbackRating_check" CHECK ("feedbackRating" IS NULL OR ("feedbackRating" BETWEEN 1 AND 5));

-- AddForeignKey
ALTER TABLE "TicketClosureCycle" ADD CONSTRAINT "TicketClosureCycle_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
