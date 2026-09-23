-- Avisos de chamado: e-mail de abertura configurável e registro de entrega.
--
-- 100% aditivo: só CREATE (tipos, tabelas, índices e uma FK com CASCADE). Nenhuma
-- linha existente é lida ou alterada, e nada que já funcionava depende disto.
--
-- TicketNotificationConfig é tabela própria (e não coluna de
-- TicketApproverConfig) porque a existência de linha naquela tabela significa
-- "o espaço configurou a aprovação"; reaproveitá-la ativaria a exigência de
-- aprovação sem ninguém ter escolhido.
--
-- TicketEmailDelivery guarda o resultado do envio: o sendEmail não lança, ele
-- devolve { success: false }, e sem uma linha onde gravar a falha ela sumia.
-- CreateEnum
CREATE TYPE "TicketEmailKind" AS ENUM ('OPENING');

-- CreateEnum
CREATE TYPE "TicketEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "TicketNotificationConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "newTicketEmail" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketNotificationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketEmailDelivery" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "kind" "TicketEmailKind" NOT NULL,
    "status" "TicketEmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketEmailDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TicketNotificationConfig_tenantId_space_key" ON "TicketNotificationConfig"("tenantId", "space");

-- CreateIndex
CREATE INDEX "TicketEmailDelivery_kind_status_idx" ON "TicketEmailDelivery"("kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TicketEmailDelivery_ticketId_kind_key" ON "TicketEmailDelivery"("ticketId", "kind");

-- AddForeignKey
ALTER TABLE "TicketEmailDelivery" ADD CONSTRAINT "TicketEmailDelivery_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

