-- Feature-057.1 — recuperação de clientes (regras e tentativas). Aditiva: duas
-- tabelas novas. O canal é INTERNO (central de notificações da 053); nada sai
-- por e-mail, WhatsApp ou Telegram.
CREATE TABLE "SaasRecoveryRule" (
  "id" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "delayDays" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 1,
  "intervalDays" INTEGER NOT NULL DEFAULT 7,
  "channel" TEXT NOT NULL DEFAULT 'INTERNAL',
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "couponCode" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasRecoveryRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasRecoveryRule_reason" CHECK ("reason" IN ('TRIAL_ENDING','TRIAL_ENDED','PAYMENT_PENDING','CANCELED','INACTIVE','ONBOARDING_ABANDONED')),
  CONSTRAINT "SaasRecoveryRule_channel" CHECK ("channel" = 'INTERNAL'),
  CONSTRAINT "SaasRecoveryRule_delay" CHECK ("delayDays" BETWEEN 0 AND 90),
  CONSTRAINT "SaasRecoveryRule_attempts" CHECK ("maxAttempts" BETWEEN 1 AND 5),
  CONSTRAINT "SaasRecoveryRule_interval" CHECK ("intervalDays" BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX "SaasRecoveryRule_productKey_reason_key" ON "SaasRecoveryRule"("productKey","reason");

CREATE TABLE "SaasRecoveryAttempt" (
  "id" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "episodeKey" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "dedupKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SENT',
  "sentAt" TIMESTAMP(3) NOT NULL,
  "recoveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasRecoveryAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasRecoveryAttempt_status" CHECK ("status" IN ('SENT','RECOVERED')),
  CONSTRAINT "SaasRecoveryAttempt_number" CHECK ("attemptNumber" >= 1)
);
CREATE UNIQUE INDEX "SaasRecoveryAttempt_dedupKey_key" ON "SaasRecoveryAttempt"("dedupKey");
CREATE INDEX "SaasRecoveryAttempt_organizationId_reason_idx" ON "SaasRecoveryAttempt"("organizationId","reason");
CREATE INDEX "SaasRecoveryAttempt_status_sentAt_idx" ON "SaasRecoveryAttempt"("status","sentAt");
ALTER TABLE "SaasRecoveryAttempt" ADD CONSTRAINT "SaasRecoveryAttempt_ruleId_fkey"
  FOREIGN KEY ("ruleId") REFERENCES "SaasRecoveryRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
