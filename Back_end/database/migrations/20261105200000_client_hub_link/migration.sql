-- Vínculo explícito entre organização SaaS e cliente da agência.
-- Reversão, só quando não houver dependência:
--   DROP TABLE IF EXISTS "ClientHubDecision";
--   DROP TABLE IF EXISTS "ClientHubAudit";
--   DROP TABLE IF EXISTS "ClientHubLink";
--   DROP TABLE IF EXISTS "ClientHubInvite";

CREATE TABLE "ClientHubInvite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientHubInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientHubInvite_tokenHash_key" ON "ClientHubInvite"("tokenHash");
CREATE INDEX "ClientHubInvite_organizationId_idx" ON "ClientHubInvite"("organizationId");
CREATE INDEX "ClientHubInvite_clientId_idx" ON "ClientHubInvite"("clientId");
CREATE UNIQUE INDEX "ClientHubInvite_open_organization_idx"
    ON "ClientHubInvite"("organizationId")
    WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;
CREATE UNIQUE INDEX "ClientHubInvite_open_client_idx"
    ON "ClientHubInvite"("clientId")
    WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;

CREATE TABLE "ClientHubLink" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "acceptedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientHubLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientHubLink_organizationId_key" ON "ClientHubLink"("organizationId");
CREATE UNIQUE INDEX "ClientHubLink_clientId_key" ON "ClientHubLink"("clientId");
CREATE UNIQUE INDEX "ClientHubLink_inviteId_key" ON "ClientHubLink"("inviteId");

CREATE TABLE "ClientHubAudit" (
    "id" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientHubAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientHubAudit_inviteId_createdAt_idx" ON "ClientHubAudit"("inviteId", "createdAt");

CREATE TABLE "ClientHubDecision" (
    "id" TEXT NOT NULL,
    "projectPlanId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "comment" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientHubDecision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientHubDecision_projectPlanId_version_key"
    ON "ClientHubDecision"("projectPlanId", "version");
CREATE INDEX "ClientHubDecision_organizationId_idx" ON "ClientHubDecision"("organizationId");

ALTER TABLE "ClientHubInvite"
    ADD CONSTRAINT "ClientHubInvite_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientHubInvite"
    ADD CONSTRAINT "ClientHubInvite_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientHubLink"
    ADD CONSTRAINT "ClientHubLink_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientHubLink"
    ADD CONSTRAINT "ClientHubLink_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClientHubLink"
    ADD CONSTRAINT "ClientHubLink_inviteId_fkey"
    FOREIGN KEY ("inviteId") REFERENCES "ClientHubInvite"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClientHubAudit"
    ADD CONSTRAINT "ClientHubAudit_inviteId_fkey"
    FOREIGN KEY ("inviteId") REFERENCES "ClientHubInvite"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClientHubDecision"
    ADD CONSTRAINT "ClientHubDecision_projectPlanId_fkey"
    FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
