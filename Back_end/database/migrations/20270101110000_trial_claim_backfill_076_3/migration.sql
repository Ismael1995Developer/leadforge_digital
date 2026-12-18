-- Feature-076.3: marca do backfill completo do registro contra teste repetido
-- (docs/features/Feature-076-login-social.md, §7.7). Aditiva; sem dado pessoal.

-- CreateTable
CREATE TABLE "SaasTrialClaimBackfill" (
    "keyVersion" INTEGER NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "candidates" INTEGER NOT NULL,

    CONSTRAINT "SaasTrialClaimBackfill_pkey" PRIMARY KEY ("keyVersion")
);

ALTER TABLE "SaasTrialClaimBackfill"
  ADD CONSTRAINT "SaasTrialClaimBackfill_keyVersion_check" CHECK ("keyVersion" >= 1),
  ADD CONSTRAINT "SaasTrialClaimBackfill_candidates_check" CHECK ("candidates" >= 0);
