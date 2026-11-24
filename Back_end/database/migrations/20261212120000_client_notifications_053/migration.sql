-- Feature-053.1 — notificações do cliente SaaS. Aditiva: tabelas e enum novos.
CREATE TYPE "SaasClientNotificationCategory" AS ENUM
  ('SYSTEM','FINANCIAL','SUPPORT','UPDATES','PROMOTIONS','LOYALTY','ONBOARDING');

CREATE TABLE "SaasClientNotification" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "category" "SaasClientNotificationCategory" NOT NULL,
  "critical" BOOLEAN NOT NULL DEFAULT false,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "href" TEXT,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "source" TEXT NOT NULL DEFAULT 'system',
  "dedupKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasClientNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaasClientNotification_dedupKey_key" ON "SaasClientNotification"("dedupKey");
CREATE INDEX "SaasClientNotification_organizationId_startsAt_idx" ON "SaasClientNotification"("organizationId","startsAt");
ALTER TABLE "SaasClientNotification" ADD CONSTRAINT "SaasClientNotification_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SaasClientNotificationState" (
  "id" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "subjectKey" TEXT NOT NULL,
  "readAt" TIMESTAMP(3),
  "archivedAt" TIMESTAMP(3),
  CONSTRAINT "SaasClientNotificationState_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaasClientNotificationState_notificationId_subjectKey_key" ON "SaasClientNotificationState"("notificationId","subjectKey");
CREATE INDEX "SaasClientNotificationState_subjectKey_idx" ON "SaasClientNotificationState"("subjectKey");
ALTER TABLE "SaasClientNotificationState" ADD CONSTRAINT "SaasClientNotificationState_notificationId_fkey"
  FOREIGN KEY ("notificationId") REFERENCES "SaasClientNotification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SaasClientNotificationPreference" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "subjectKey" TEXT NOT NULL,
  "category" "SaasClientNotificationCategory" NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  CONSTRAINT "SaasClientNotificationPreference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaasClientNotificationPreference_organizationId_subjectKey__key"
  ON "SaasClientNotificationPreference"("organizationId","subjectKey","category");
ALTER TABLE "SaasClientNotificationPreference" ADD CONSTRAINT "SaasClientNotificationPreference_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
