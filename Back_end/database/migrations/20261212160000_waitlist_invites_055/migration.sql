-- Feature-055.3 — convites em lote da lista de espera. Aditiva.
CREATE TABLE "SaasWaitlistInviteBatch" (
  "id" TEXT NOT NULL,
  "waitlistId" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "interestFilter" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasWaitlistInviteBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SaasWaitlistInviteBatch_waitlistId_createdAt_idx" ON "SaasWaitlistInviteBatch"("waitlistId","createdAt");
ALTER TABLE "SaasWaitlistEntry"
  ADD COLUMN "inviteBatchId" TEXT,
  ADD COLUMN "invitedAt" TIMESTAMP(3);
ALTER TABLE "SaasWaitlistEntry" ADD CONSTRAINT "SaasWaitlistEntry_inviteBatchId_fkey"
  FOREIGN KEY ("inviteBatchId") REFERENCES "SaasWaitlistInviteBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
