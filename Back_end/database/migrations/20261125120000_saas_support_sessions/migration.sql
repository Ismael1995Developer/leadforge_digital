-- Feature-030: entradas de suporte do Master (trilha + sessão somente leitura).
-- Só acrescenta tabela; nada existente muda.
CREATE TABLE "SaasSupportSession" (
    "id" TEXT NOT NULL,
    "masterUserId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "SaasSupportSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SaasSupportSession_expires_after_created" CHECK ("expiresAt" > "createdAt")
);

CREATE INDEX "SaasSupportSession_masterUserId_createdAt_idx" ON "SaasSupportSession"("masterUserId", "createdAt");
CREATE INDEX "SaasSupportSession_organizationId_createdAt_idx" ON "SaasSupportSession"("organizationId", "createdAt");

ALTER TABLE "SaasSupportSession" ADD CONSTRAINT "SaasSupportSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
