-- Feature-055.1 — lista de espera dos SaaS. Aditiva: duas tabelas novas.
CREATE TABLE "SaasWaitlist" (
  "id" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "campaign" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "ctaLabel" TEXT NOT NULL DEFAULT 'Quero entrar na lista',
  "purpose" TEXT NOT NULL,
  "consentText" TEXT NOT NULL,
  "consentVersion" INTEGER NOT NULL DEFAULT 1,
  "interests" TEXT[],
  "capacity" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "noindex" BOOLEAN NOT NULL DEFAULT true,
  "embedOrigins" TEXT[],
  "closedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasWaitlist_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasWaitlist_status_check" CHECK ("status" IN ('DRAFT','OPEN','CLOSED'))
);
CREATE UNIQUE INDEX "SaasWaitlist_slug_key" ON "SaasWaitlist"("slug");
CREATE INDEX "SaasWaitlist_productKey_status_idx" ON "SaasWaitlist"("productKey","status");

CREATE TABLE "SaasWaitlistEntry" (
  "id" TEXT NOT NULL,
  "waitlistId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "emailCanonical" TEXT NOT NULL,
  "interest" TEXT,
  "consentAt" TIMESTAMP(3) NOT NULL,
  "consentVersion" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUBSCRIBED',
  "unsubscribedAt" TIMESTAMP(3),
  "convertedOrganizationId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "anonymizedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasWaitlistEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasWaitlistEntry_status_check" CHECK ("status" IN ('SUBSCRIBED','INVITED','CONVERTED','UNSUBSCRIBED'))
);
CREATE UNIQUE INDEX "SaasWaitlistEntry_waitlistId_emailCanonical_key" ON "SaasWaitlistEntry"("waitlistId","emailCanonical");
CREATE INDEX "SaasWaitlistEntry_waitlistId_status_createdAt_idx" ON "SaasWaitlistEntry"("waitlistId","status","createdAt");
ALTER TABLE "SaasWaitlistEntry" ADD CONSTRAINT "SaasWaitlistEntry_waitlistId_fkey"
  FOREIGN KEY ("waitlistId") REFERENCES "SaasWaitlist"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
