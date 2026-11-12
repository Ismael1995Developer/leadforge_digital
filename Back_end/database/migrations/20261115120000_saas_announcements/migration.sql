-- Feature-019.6 — anúncios do SaaS (faixa, cartão de canto e popup no /flow),
-- segmentados por pacote e produto, e a dispensa de cada usuário.
--
-- Aditiva: dois enums novos, duas tabelas novas e nada existente muda. Sem
-- backfill. O anúncio pertence ao tenant `leadforge` (espaço `marketing`); a
-- dispensa é por usuário e cai junto com o usuário ou com o anúncio.

CREATE TYPE "SaasAnnouncementKind" AS ENUM ('PROMO', 'NEWS');
CREATE TYPE "SaasAnnouncementFormat" AS ENUM ('STRIP', 'CORNER', 'MODAL');
CREATE TYPE "SaasAnnouncementStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED');

CREATE TABLE "SaasAnnouncement" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL DEFAULT 'marketing',
  "kind" "SaasAnnouncementKind" NOT NULL DEFAULT 'PROMO',
  "format" "SaasAnnouncementFormat" NOT NULL,
  "status" "SaasAnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "linkLabel" TEXT,
  "linkUrl" TEXT,
  "packages" TEXT[],
  "products" TEXT[],
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "priority" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),

  CONSTRAINT "SaasAnnouncement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasAnnouncementDismissal" (
  "id" TEXT NOT NULL,
  "announcementId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasAnnouncementDismissal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaasAnnouncement_tenantId_space_status_deletedAt_idx"
  ON "SaasAnnouncement"("tenantId", "space", "status", "deletedAt");

CREATE UNIQUE INDEX "SaasAnnouncementDismissal_announcementId_userId_key"
  ON "SaasAnnouncementDismissal"("announcementId", "userId");

CREATE INDEX "SaasAnnouncementDismissal_userId_idx"
  ON "SaasAnnouncementDismissal"("userId");

ALTER TABLE "SaasAnnouncementDismissal"
  ADD CONSTRAINT "SaasAnnouncementDismissal_announcementId_fkey"
  FOREIGN KEY ("announcementId") REFERENCES "SaasAnnouncement"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasAnnouncementDismissal"
  ADD CONSTRAINT "SaasAnnouncementDismissal_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
