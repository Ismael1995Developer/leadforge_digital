-- Feature-053.2 — comunicados administrativos ao cliente SaaS. Aditiva.
CREATE TABLE "SaasBroadcast" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "category" "SaasClientNotificationCategory" NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "href" TEXT,
  "products" TEXT[],
  "packages" TEXT[],
  "organizationIds" TEXT[],
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3),
  "priority" INTEGER NOT NULL DEFAULT 0,
  "critical" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasBroadcast_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SaasBroadcast_status_deletedAt_idx" ON "SaasBroadcast"("status","deletedAt");
