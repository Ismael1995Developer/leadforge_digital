-- Central de E-mails Etapa 9A: override de template transacional por Space.
-- Aditivo. Sem defaults do sistema no banco — CODE_RENDERER permanece fallback.

CREATE TABLE "SpaceEmailTemplateOverride" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "subjectTemplate" TEXT NOT NULL,
    "bodyTemplate" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpaceEmailTemplateOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SpaceEmailTemplateOverride_tenantId_space_eventKey_key"
  ON "SpaceEmailTemplateOverride"("tenantId", "space", "eventKey");

CREATE INDEX "SpaceEmailTemplateOverride_tenantId_space_idx"
  ON "SpaceEmailTemplateOverride"("tenantId", "space");
