-- Central de E-mails Etapa 12: destinatário principal funcional por Client.
-- Aditivo. Não altera EmailCopyRecipient (CC).

CREATE TABLE "ClientFunctionalEmailRecipient" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientFunctionalEmailRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientFunctionalEmailRecipient_tenantId_space_clientId_purpose_key"
  ON "ClientFunctionalEmailRecipient"("tenantId", "space", "clientId", "purpose");

CREATE INDEX "ClientFunctionalEmailRecipient_tenantId_space_clientId_idx"
  ON "ClientFunctionalEmailRecipient"("tenantId", "space", "clientId");

CREATE INDEX "ClientFunctionalEmailRecipient_tenantId_space_purpose_idx"
  ON "ClientFunctionalEmailRecipient"("tenantId", "space", "purpose");

ALTER TABLE "ClientFunctionalEmailRecipient"
  ADD CONSTRAINT "ClientFunctionalEmailRecipient_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
