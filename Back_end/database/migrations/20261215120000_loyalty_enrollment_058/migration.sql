-- Feature-058.1 — vínculo da fidelidade. Aditiva: uma tabela nova. Cada cliente
-- que entra com o programa ATIVO ganha um vínculo (com código); programa
-- pausado só continua valendo para quem já tem o vínculo.
CREATE TABLE "SaasLoyaltyEnrollment" (
  "id" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "enrolledAt" TIMESTAMP(3) NOT NULL,
  "brokenChargeId" TEXT,
  "brokenAt" TIMESTAMP(3),
  "breakNotifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasLoyaltyEnrollment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasLoyaltyEnrollment_programId_fkey" FOREIGN KEY ("programId") REFERENCES "SaasLoyaltyProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SaasLoyaltyEnrollment_code_key" ON "SaasLoyaltyEnrollment"("code");
CREATE UNIQUE INDEX "SaasLoyaltyEnrollment_programId_organizationId_key" ON "SaasLoyaltyEnrollment"("programId","organizationId");
CREATE INDEX "SaasLoyaltyEnrollment_organizationId_idx" ON "SaasLoyaltyEnrollment"("organizationId");
CREATE INDEX "SaasLoyaltyEnrollment_break_pending_idx" ON "SaasLoyaltyEnrollment"("brokenAt") WHERE "brokenAt" IS NOT NULL AND "breakNotifiedAt" IS NULL;
