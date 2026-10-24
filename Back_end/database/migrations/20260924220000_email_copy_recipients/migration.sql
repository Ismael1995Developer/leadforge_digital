-- Central de E-mails Etapa 5: destinatários de cópia normalizados.
-- Aditivo. Unicidade de e-mail por escopo via índices parciais
-- (clientId NULL ≠ preenchido no PostgreSQL em UNIQUE simples).

CREATE TABLE "EmailCopyRecipient" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailCopyRecipient_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmailCopyRecipientEvent" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,

    CONSTRAINT "EmailCopyRecipientEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailCopyRecipient_tenantId_space_clientId_idx" ON "EmailCopyRecipient"("tenantId", "space", "clientId");

CREATE INDEX "EmailCopyRecipient_tenantId_space_email_idx" ON "EmailCopyRecipient"("tenantId", "space", "email");

CREATE UNIQUE INDEX "EmailCopyRecipient_space_wide_email_uidx"
  ON "EmailCopyRecipient"("tenantId", "space", "email")
  WHERE "clientId" IS NULL;

CREATE UNIQUE INDEX "EmailCopyRecipient_client_email_uidx"
  ON "EmailCopyRecipient"("tenantId", "space", "clientId", "email")
  WHERE "clientId" IS NOT NULL;

CREATE UNIQUE INDEX "EmailCopyRecipientEvent_recipientId_eventKey_key"
  ON "EmailCopyRecipientEvent"("recipientId", "eventKey");

CREATE INDEX "EmailCopyRecipientEvent_eventKey_idx"
  ON "EmailCopyRecipientEvent"("eventKey");

ALTER TABLE "EmailCopyRecipient"
  ADD CONSTRAINT "EmailCopyRecipient_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmailCopyRecipientEvent"
  ADD CONSTRAINT "EmailCopyRecipientEvent_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "EmailCopyRecipient"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
