-- Central de E-mails por Space (Etapa 2) — estritamente aditiva:
-- tabela nova para CC por evento/Space. Sem backfill. Sem linha = comportamento
-- legado (sem CC). Unicidade (tenantId, space, eventKey) impede compartilhar
-- configuração entre Spaces.

CREATE TABLE "SpaceEmailEventConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "ccEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpaceEmailEventConfig_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SpaceEmailEventConfig_tenantId_space_eventKey_key"
  ON "SpaceEmailEventConfig"("tenantId", "space", "eventKey");

CREATE INDEX "SpaceEmailEventConfig_tenantId_space_idx"
  ON "SpaceEmailEventConfig"("tenantId", "space");
