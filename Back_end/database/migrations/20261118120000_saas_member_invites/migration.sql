-- Feature-021.1 — convite de membro da equipe do cliente SaaS.
--
-- Aditiva: uma tabela nova; nada existente muda. O papel do vínculo
-- (TenantMembership.role) já é texto livre: `manager` entra sem alterar coluna.

CREATE TABLE "SaasMemberInvite" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'member',
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdById" TEXT,
  "acceptedAt" TIMESTAMP(3),
  "acceptedById" TEXT,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasMemberInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasMemberInvite_tokenHash_key" ON "SaasMemberInvite"("tokenHash");
CREATE INDEX "SaasMemberInvite_tenantId_email_idx" ON "SaasMemberInvite"("tenantId", "email");
CREATE INDEX "SaasMemberInvite_tenantId_createdAt_idx" ON "SaasMemberInvite"("tenantId", "createdAt");

ALTER TABLE "SaasMemberInvite"
  ADD CONSTRAINT "SaasMemberInvite_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
