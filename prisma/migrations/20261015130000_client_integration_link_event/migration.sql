-- PR 4D.2 (revisão) — histórico append-only de vínculo com plataforma externa
-- e flag de vínculo estimado na apuração do custo Bolten.
--
-- ClientIntegration é UMA linha por cliente + plataforma, reaproveitada ao
-- desvincular/revincular e ao trocar de projeto: não guarda os períodos. A
-- tabela nova só recebe linhas (sem UPDATE/DELETE pelo código) e é o que a
-- apuração usa para o dia a dia do vínculo. Sem backfill: o que veio antes é
-- estimado pela linha de ClientIntegration e marcado `linkEstimated`.
CREATE TYPE "ClientIntegrationLinkEventKind" AS ENUM ('LINKED', 'UNLINKED');

CREATE TABLE "ClientIntegrationLinkEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "platform" "IntegrationPlatform" NOT NULL,
    "kind" "ClientIntegrationLinkEventKind" NOT NULL,
    "externalId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientIntegrationLinkEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientIntegrationLinkEvent_tenantId_space_clientId_platform_idx"
  ON "ClientIntegrationLinkEvent"("tenantId", "space", "clientId", "platform", "occurredAt");

ALTER TABLE "ExternalAddonCostAccrual"
  ADD COLUMN "linkEstimated" BOOLEAN NOT NULL DEFAULT false;
