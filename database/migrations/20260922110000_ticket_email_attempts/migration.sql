-- Tentativas de envio do e-mail de chamado: registro E limitador persistente.
--
-- 100% aditivo (só CREATE + uma FK com CASCADE). Os limites do reenvio são
-- contagens sobre esta tabela, então valem entre instâncias do painel e
-- sobrevivem a restart — o `rateLimit` em memória do projeto não faria isso.
-- Só a CATEGORIA da falha é guardada, nunca o erro cru do SMTP.

-- CreateEnum
CREATE TYPE "TicketEmailTrigger" AS ENUM ('CREATE', 'RESEND');

-- CreateEnum
CREATE TYPE "TicketEmailAttemptOutcome" AS ENUM ('SENT', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "TicketEmailAttempt" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "trigger" "TicketEmailTrigger" NOT NULL,
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "outcome" "TicketEmailAttemptOutcome",
    "errorCategory" TEXT,

    CONSTRAINT "TicketEmailAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TicketEmailAttempt_deliveryId_startedAt_idx" ON "TicketEmailAttempt"("deliveryId", "startedAt");

-- CreateIndex
CREATE INDEX "TicketEmailAttempt_tenantId_trigger_startedAt_idx" ON "TicketEmailAttempt"("tenantId", "trigger", "startedAt");

-- CreateIndex
CREATE INDEX "TicketEmailAttempt_requestedById_trigger_startedAt_idx" ON "TicketEmailAttempt"("requestedById", "trigger", "startedAt");

-- AddForeignKey
ALTER TABLE "TicketEmailAttempt" ADD CONSTRAINT "TicketEmailAttempt_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "TicketEmailDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
