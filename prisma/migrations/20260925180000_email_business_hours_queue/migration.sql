-- Fila persistente de e-mails automáticos externos fora do horário comercial.
-- Aditiva. Não altera TicketEmailDelivery (tickets mantêm CAS próprio).

DO $$ BEGIN
  CREATE TYPE "EmailDeliveryQueueStatus" AS ENUM (
    'WAITING',
    'PROCESSING',
    'SENT',
    'FAILED',
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "EmailDeliveryQueue" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "space" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "clientId" TEXT,
  "ticketId" TEXT,
  "status" "EmailDeliveryQueueStatus" NOT NULL DEFAULT 'WAITING',
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "eventOccurredAt" TIMESTAMP(3) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "recipientHint" JSONB NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "claimedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailDeliveryQueue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EmailDeliveryQueue_tenantId_space_idempotencyKey_key"
  ON "EmailDeliveryQueue"("tenantId", "space", "idempotencyKey");

CREATE INDEX IF NOT EXISTS "EmailDeliveryQueue_tenantId_space_status_scheduledFor_idx"
  ON "EmailDeliveryQueue"("tenantId", "space", "status", "scheduledFor");

CREATE INDEX IF NOT EXISTS "EmailDeliveryQueue_status_scheduledFor_idx"
  ON "EmailDeliveryQueue"("status", "scheduledFor");
