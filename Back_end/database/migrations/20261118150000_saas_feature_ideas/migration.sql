-- Feature-021.5 — ideias de funcionalidade e votos do cliente SaaS. Aditiva.
CREATE TYPE "SaasIdeaStatus" AS ENUM ('PENDING', 'OPEN', 'PLANNED', 'IN_PROGRESS', 'LAUNCHED', 'DECLINED');

CREATE TABLE "SaasFeatureIdea" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "authorUserId" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" "SaasIdeaStatus" NOT NULL DEFAULT 'PENDING',
  "announcementId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SaasFeatureIdea_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasFeatureVote" (
  "id" TEXT NOT NULL,
  "ideaId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasFeatureVote_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaasFeatureIdea_status_createdAt_idx" ON "SaasFeatureIdea"("status", "createdAt");
CREATE INDEX "SaasFeatureIdea_organizationId_createdAt_idx" ON "SaasFeatureIdea"("organizationId", "createdAt");
CREATE UNIQUE INDEX "SaasFeatureVote_ideaId_userId_key" ON "SaasFeatureVote"("ideaId", "userId");
CREATE INDEX "SaasFeatureVote_userId_idx" ON "SaasFeatureVote"("userId");

ALTER TABLE "SaasFeatureIdea"
  ADD CONSTRAINT "SaasFeatureIdea_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasFeatureVote"
  ADD CONSTRAINT "SaasFeatureVote_ideaId_fkey"
  FOREIGN KEY ("ideaId") REFERENCES "SaasFeatureIdea"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
