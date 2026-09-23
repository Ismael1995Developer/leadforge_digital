-- Vínculo opcional para preservar chamados legados e Spaces internos.
ALTER TABLE "Ticket" ADD COLUMN "clientId" TEXT;

CREATE INDEX "Ticket_tenantId_space_clientId_idx"
ON "Ticket"("tenantId", "space", "clientId");

ALTER TABLE "Ticket"
ADD CONSTRAINT "Ticket_clientId_fkey"
FOREIGN KEY ("clientId") REFERENCES "Client"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
