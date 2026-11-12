-- Feature-021.6 — indicações e afiliados do SaaS. Aditiva: dois enums, duas tabelas.
CREATE TYPE "SaasReferralKind" AS ENUM ('REFERRAL', 'AFFILIATE');
CREATE TYPE "SaasReferralStatus" AS ENUM ('PENDING', 'CONVERTED');

CREATE TABLE "SaasReferralCode" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "kind" "SaasReferralKind" NOT NULL,
  "organizationId" TEXT,
  "affiliateName" TEXT,
  "affiliateEmail" TEXT,
  "commissionBps" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasReferralCode_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasReferralCode_commission_check" CHECK ("commissionBps" IS NULL OR ("commissionBps" >= 0 AND "commissionBps" <= 5000))
);

CREATE TABLE "SaasReferralAttribution" (
  "id" TEXT NOT NULL,
  "codeId" TEXT NOT NULL,
  "referredUserId" TEXT NOT NULL,
  "status" "SaasReferralStatus" NOT NULL DEFAULT 'PENDING',
  "convertedAt" TIMESTAMP(3),
  "commissionCents" INTEGER,
  "rewardGrantId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasReferralAttribution_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasReferralCode_code_key" ON "SaasReferralCode"("code");
CREATE UNIQUE INDEX "SaasReferralCode_organizationId_key" ON "SaasReferralCode"("organizationId");
CREATE UNIQUE INDEX "SaasReferralAttribution_referredUserId_key" ON "SaasReferralAttribution"("referredUserId");
CREATE INDEX "SaasReferralAttribution_codeId_status_idx" ON "SaasReferralAttribution"("codeId", "status");
CREATE INDEX "SaasReferralAttribution_status_createdAt_idx" ON "SaasReferralAttribution"("status", "createdAt");

ALTER TABLE "SaasReferralCode"
  ADD CONSTRAINT "SaasReferralCode_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasReferralAttribution"
  ADD CONSTRAINT "SaasReferralAttribution_codeId_fkey"
  FOREIGN KEY ("codeId") REFERENCES "SaasReferralCode"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
