-- Feature-021.7 — chat do cliente SaaS com a LeadForge (polling). Aditiva.
CREATE TYPE "SaasChatDirection" AS ENUM ('CLIENT', 'STAFF');

CREATE TABLE "SaasChatThread" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "lastMessageAt" TIMESTAMP(3),
  "staffUnread" INTEGER NOT NULL DEFAULT 0,
  "clientUnread" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SaasChatThread_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaasChatMessage" (
  "id" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "direction" "SaasChatDirection" NOT NULL,
  "authorUserId" TEXT,
  "authorName" TEXT,
  "text" TEXT NOT NULL,
  "idempotencyKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasChatThread_organizationId_key" ON "SaasChatThread"("organizationId");
CREATE INDEX "SaasChatThread_lastMessageAt_idx" ON "SaasChatThread"("lastMessageAt");
CREATE UNIQUE INDEX "SaasChatMessage_threadId_idempotencyKey_key" ON "SaasChatMessage"("threadId", "idempotencyKey");
CREATE INDEX "SaasChatMessage_threadId_createdAt_idx" ON "SaasChatMessage"("threadId", "createdAt");

ALTER TABLE "SaasChatThread"
  ADD CONSTRAINT "SaasChatThread_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasChatMessage"
  ADD CONSTRAINT "SaasChatMessage_threadId_fkey"
  FOREIGN KEY ("threadId") REFERENCES "SaasChatThread"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
