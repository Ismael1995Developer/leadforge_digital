-- Feature-019.8 — chamados do cliente SaaS. O cliente registra o pedido; uma
-- rotina da agência o transforma em Ticket na fila da LeadForge.
--
-- Aditiva: um enum e uma tabela novos; nada existente muda. Sem backfill.
-- A organização nunca é apagada (RESTRICT); se o usuário ou o ticket somem,
-- o pedido fica (SET NULL).

CREATE TYPE "SaasSupportCategory" AS ENUM ('PROBLEM', 'BILLING', 'PLAN', 'COUPON', 'OTHER');

CREATE TABLE "SaasSupportRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "requesterUserId" TEXT,
  "category" "SaasSupportCategory" NOT NULL,
  "subject" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "ticketId" TEXT,
  "materializedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasSupportRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasSupportRequest_idempotencyKey_key"
  ON "SaasSupportRequest"("idempotencyKey");

CREATE INDEX "SaasSupportRequest_organizationId_createdAt_idx"
  ON "SaasSupportRequest"("organizationId", "createdAt");

CREATE INDEX "SaasSupportRequest_materializedAt_createdAt_idx"
  ON "SaasSupportRequest"("materializedAt", "createdAt");

CREATE INDEX "SaasSupportRequest_ticketId_idx"
  ON "SaasSupportRequest"("ticketId");

ALTER TABLE "SaasSupportRequest"
  ADD CONSTRAINT "SaasSupportRequest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasSupportRequest"
  ADD CONSTRAINT "SaasSupportRequest_requesterUserId_fkey"
  FOREIGN KEY ("requesterUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasSupportRequest"
  ADD CONSTRAINT "SaasSupportRequest_ticketId_fkey"
  FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
